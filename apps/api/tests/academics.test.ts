import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createPool, withTenantTransaction } from "@erp/database";
import type { Server } from "node:http";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppModule } from "../src/app.module.js";
import { startTestDatabase, type TestDatabase } from "../../../packages/database/tests/harness.js";
import {
  addDomain,
  appPoolFor,
  provisionActive,
  seedApplication,
  signedInUser,
  testEnv,
} from "./support.js";

/**
 * Academic structure, curriculum and course registration over HTTP. Each rule is checked against a
 * real database: the registration window, capacity, the credit limit, one section per course,
 * prerequisites, the frozen approved curriculum, and the registration history.
 */

const HOST = "academics.test";
const OTHER_HOST = "academics-other.test";

let db: TestDatabase;
let migrator: pg.Pool;
let platform: pg.Pool;
let appPool: pg.Pool;
let app: INestApplication;
let tenant: string;
let departmentId: string;
let yearId: string;
let sessionId: string;
let offeringId: string;
const cookies: Record<string, string> = {};

function server(): Server {
  return app.getHttpServer() as Server;
}

function day(offset: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function send(
  method: "get" | "post" | "patch" | "put",
  path: string,
  role: string,
  body?: object,
  host = HOST,
) {
  const agent = request(server());
  const started =
    method === "get"
      ? agent.get(path)
      : method === "post"
        ? agent.post(path)
        : method === "patch"
          ? agent.patch(path)
          : agent.put(path);
  const req = started.set("Host", host).set("Cookie", cookies[role] ?? "");
  if (method !== "get") req.set("X-ERP-Request", "1");
  return body === undefined ? req : req.send(body);
}

async function createCourse(code: string, credits: number): Promise<string> {
  const res = await send("post", "/v1/academics/courses", "registrar", {
    department_id: departmentId,
    code,
    title: `Course ${code}`,
    credits,
  });
  if (res.status !== 201)
    throw new Error(`course ${code}: ${String(res.status)} ${JSON.stringify(res.body)}`);
  return (res.body as { id: string }).id;
}

async function createSemester(number: number, maxCredits: number): Promise<string> {
  const res = await send("post", "/v1/academics/semesters", "registrar", {
    academic_year_id: yearId,
    number,
    name: `Semester ${String(number)}`,
    starts_on: day(-30),
    ends_on: day(120),
    registration_opens_on: day(-1),
    registration_closes_on: day(30),
    max_credits: maxCredits,
  });
  if (res.status !== 201)
    throw new Error(`semester: ${String(res.status)} ${JSON.stringify(res.body)}`);
  const id = (res.body as { id: string }).id;
  const opened = await send("post", `/v1/academics/semesters/${id}/status`, "registrar", {
    status: "open",
  });
  if (opened.status !== 200) throw new Error("could not open semester");
  return id;
}

async function createOffering(
  semesterId: string,
  courseId: string,
  section: string,
  capacity: number,
): Promise<string> {
  const res = await send("post", "/v1/academics/offerings", "registrar", {
    semester_id: semesterId,
    course_id: courseId,
    section_code: section,
    capacity,
  });
  if (res.status !== 201)
    throw new Error(`offering: ${String(res.status)} ${JSON.stringify(res.body)}`);
  return (res.body as { id: string }).id;
}

const personal = {
  date_of_birth: "2007-04-12",
  gender: "female",
  nationality: "Indian",
  address_line: "14 Lake View Road",
  city: "Pune",
  state: "Maharashtra",
  postal_code: "411001",
};
const academic = [
  {
    qualification: "class_12",
    institution_name: "Sunrise Junior College",
    board_or_university: "State Board",
    year_of_passing: 2025,
    percentage: 88.5,
  },
];
const guardian = {
  relation: "father",
  full_name: "Rahul Sharma",
  mobile: "+91 98765 11111",
  occupation: "Engineer",
};
const CONFIRM_PATH = [
  "DOCUMENTS_PENDING",
  "UNDER_VERIFICATION",
  "ELIGIBILITY_PENDING",
  "ELIGIBLE",
  "UNDER_REVIEW",
  "SELECTED",
  "OFFER_ISSUED",
  "OFFER_ACCEPTED",
  "ADMISSION_CONFIRMED",
];

/** Takes an applicant through admission and enrollment, and returns the student id. */
async function enrolledStudent(email: string, activate: boolean): Promise<string> {
  const created = await send("post", "/v1/admissions/applications", "admin", {
    admission_session_id: sessionId,
    first_name: "Asha",
    last_name: "Rao",
    email,
    offering_ids: [offeringId],
  });
  const applicationId = (created.body as { id: string }).id;
  await send("put", `/v1/admissions/applications/${applicationId}/details`, "admin", {
    personal,
    academic,
    guardian,
  });
  await send("post", `/v1/admissions/applications/${applicationId}/submit`, "admin");
  for (const status of CONFIRM_PATH) {
    await send("patch", `/v1/admissions/applications/${applicationId}/status`, "admin", {
      status,
      reason: "test",
    });
  }
  const enrolled = await send(
    "post",
    `/v1/admissions/applications/${applicationId}/enroll`,
    "registrar",
  );
  const studentId = (enrolled.body as { student_id: string }).student_id;
  if (activate) {
    await send("post", `/v1/students/${studentId}/status`, "registrar", {
      status: "ACTIVE",
      reason: "classes begin",
    });
  }
  return studentId;
}

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = createPool(db.migratorUrl, 2);
  platform = createPool(db.platformUrl, 2);
  appPool = appPoolFor(db.appUrl);

  tenant = await provisionActive(platform, "academics-main", "Academics Institute");
  const otherTenant = await provisionActive(
    platform,
    "academics-other",
    "Other Academics Institute",
  );
  await addDomain(appPool, tenant, HOST);
  await addDomain(appPool, otherTenant, OTHER_HOST);
  await withTenantTransaction(appPool, tenant, async (tx) => {
    await tx.query("INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'MAIN','Main')", [
      tenant,
    ]);
    await tx.query(
      `INSERT INTO departments (tenant_id, campus_id, code, name)
       SELECT $1, c.id, 'CSE', 'Computer science' FROM campuses c WHERE c.tenant_id = $1 AND c.code = 'MAIN'`,
      [tenant],
    );
    const year = await tx.query<{ id: string }>(
      `INSERT INTO academic_years (tenant_id, code, starts_on, ends_on, status)
       VALUES ($1, '2026-27', DATE '2026-06-01', DATE '2027-05-31', 'open') RETURNING id`,
      [tenant],
    );
    yearId = year.rows[0]?.id ?? "";
    const dept = await tx.query<{ id: string }>("SELECT id FROM departments WHERE tenant_id = $1", [
      tenant,
    ]);
    departmentId = dept.rows[0]?.id ?? "";
  });
  sessionId = (await seedApplication(appPool, tenant)).sessionId;

  cookies.admin = (
    await signedInUser(migrator, appPool, tenant, "admin@academics.test", "institution_admin")
  ).cookie;
  cookies.registrar = (
    await signedInUser(migrator, appPool, tenant, "registrar@academics.test", "registrar")
  ).cookie;
  cookies.officer = (
    await signedInUser(migrator, appPool, tenant, "officer@academics.test", "admission_officer")
  ).cookie;
  cookies.outsider = (
    await signedInUser(
      migrator,
      appPool,
      otherTenant,
      "admin@other-academics.test",
      "institution_admin",
    )
  ).cookie;

  const moduleRef = await Test.createTestingModule({
    imports: [createAppModule(testEnv(db.appUrl), { auth: null })],
  }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest option bag, documented form
  app = moduleRef.createNestApplication({ logger: ["error"] });
  await app.init();

  const offering = await send("post", `/v1/admissions/sessions/${sessionId}/offerings`, "admin", {
    campus_code: "MAIN",
    department_code: "CSE",
    code: "BSC-CS",
    name: "B.Sc. CS",
    seats_total: 60,
    status: "open",
  });
  offeringId = (offering.body as { id: string }).id;
});

afterAll(async () => {
  await app?.close();
  await appPool?.end();
  await platform?.end();
  await migrator?.end();
  await db?.stop();
});

describe("access", () => {
  it("lets the registrar read the catalogue and refuses a role without academic access", async () => {
    expect((await send("get", "/v1/academics/catalog", "registrar")).status).toBe(200);
    expect((await send("get", "/v1/academics/catalog", "officer")).status).toBe(403);
  });

  it("refuses to create structure for a role without structure permission", async () => {
    const res = await send("post", "/v1/academics/courses", "officer", {
      department_id: departmentId,
      code: "NOPE101",
      title: "Not allowed",
      credits: 3,
    });
    expect(res.status).toBe(403);
  });

  it("does not show one institution's academic records to another", async () => {
    const res = await send("get", "/v1/academics/catalog", "outsider", undefined, OTHER_HOST);
    expect(res.status).toBe(200);
    const body = res.body as { programs: unknown[]; courses: unknown[] };
    expect(body.programs).toHaveLength(0);
    expect(body.courses).toHaveLength(0);
  });
});

describe("programmes, courses and prerequisites", () => {
  let courseA = "";
  let courseB = "";

  beforeAll(async () => {
    courseA = await createCourse("CS101", 4);
    courseB = await createCourse("CS102", 3);
  });

  it("creates a programme and refuses a duplicate code", async () => {
    const body = {
      department_id: departmentId,
      code: "BSC-CS",
      name: "B.Sc. Computer Science",
      degree: "bachelors",
      total_credits: 120,
    };
    expect((await send("post", "/v1/academics/programs", "registrar", body)).status).toBe(201);
    expect((await send("post", "/v1/academics/programs", "registrar", body)).status).toBe(409);
  });

  it("refuses a prerequisite that would make a loop of courses", async () => {
    const first = await send(
      "post",
      `/v1/academics/courses/${courseB}/prerequisites`,
      "registrar",
      {
        prerequisite_course_id: courseA,
      },
    );
    expect(first.status).toBe(201);
    const loop = await send("post", `/v1/academics/courses/${courseA}/prerequisites`, "registrar", {
      prerequisite_course_id: courseB,
    });
    expect(loop.status).toBe(422);
    const self = await send("post", `/v1/academics/courses/${courseA}/prerequisites`, "registrar", {
      prerequisite_course_id: courseA,
    });
    expect(self.status).toBe(422);
  });
});

describe("curriculum versions", () => {
  let programId = "";
  let courseId = "";
  let v1 = "";

  beforeAll(async () => {
    const catalog = await send("get", "/v1/academics/catalog", "registrar");
    const body = catalog.body as {
      programs: Array<{ id: string; code: string }>;
      courses: Array<{ id: string; code: string }>;
    };
    programId = body.programs.find((row) => row.code === "BSC-CS")?.id ?? "";
    courseId = body.courses.find((row) => row.code === "CS101")?.id ?? "";
  });

  it("builds a draft, submits and approves it, and freezes it", async () => {
    const created = await send(
      "post",
      `/v1/academics/programs/${programId}/curricula`,
      "registrar",
    );
    expect(created.status).toBe(201);
    v1 = (created.body as { id: string }).id;

    const item = await send("post", `/v1/academics/curricula/${v1}/items`, "registrar", {
      course_id: courseId,
      semester_number: 1,
      kind: "core",
    });
    expect(item.status).toBe(201);

    expect((await send("post", `/v1/academics/curricula/${v1}/approve`, "registrar")).status).toBe(
      422,
    );
    expect(
      (
        await send("post", `/v1/academics/curricula/${v1}/transition`, "registrar", {
          to: "submitted",
        })
      ).status,
    ).toBe(200);
    const approved = await send("post", `/v1/academics/curricula/${v1}/approve`, "registrar", {
      reason: "board approved",
    });
    expect(approved.status).toBe(200);
    expect((approved.body as { status: string }).status).toBe("approved");

    const frozen = await send("post", `/v1/academics/curricula/${v1}/items`, "registrar", {
      course_id: courseId,
      semester_number: 2,
      kind: "elective",
    });
    expect(frozen.status).toBe(422);
  });

  it("supersedes the previous approved version when a new one is approved", async () => {
    const created = await send(
      "post",
      `/v1/academics/programs/${programId}/curricula`,
      "registrar",
    );
    const v2 = (created.body as { id: string }).id;
    await send("post", `/v1/academics/curricula/${v2}/transition`, "registrar", {
      to: "submitted",
    });
    const approved = await send("post", `/v1/academics/curricula/${v2}/approve`, "registrar");
    expect(approved.status).toBe(200);

    const list = await send("get", `/v1/academics/programs/${programId}/curricula`, "registrar");
    const statuses = (list.body as { versions: Array<{ version_number: number; status: string }> })
      .versions;
    expect(statuses.find((row) => row.version_number === 1)?.status).toBe("superseded");
    expect(statuses.find((row) => row.version_number === 2)?.status).toBe("approved");
  });
});

describe("course registration", () => {
  let activeStudent = "";
  let admittedStudent = "";
  let semesterId = "";
  let courseId = "";
  let prereqCourse = "";
  let gated = "";
  let registrationId = "";

  beforeAll(async () => {
    activeStudent = await enrolledStudent("active.student@example.test", true);
    admittedStudent = await enrolledStudent("admitted.student@example.test", false);
    semesterId = await createSemester(1, 7);
    courseId = await createCourse("ENG201", 3);
    prereqCourse = await createCourse("MATH100", 3);
    gated = await createCourse("ENG301", 3);
    await send("post", `/v1/academics/courses/${gated}/prerequisites`, "registrar", {
      prerequisite_course_id: prereqCourse,
    });
  });

  it("refuses registration for a student who is not active", async () => {
    const section = await createOffering(semesterId, courseId, "A", 30);
    const res = await send("post", "/v1/academics/registrations", "registrar", {
      student_id: admittedStudent,
      course_offering_id: section,
    });
    expect(res.status).toBe(422);
  });

  it("registers an active student and refuses a second section of the same course", async () => {
    const section = await createOffering(semesterId, courseId, "B", 30);
    const res = await send("post", "/v1/academics/registrations", "registrar", {
      student_id: activeStudent,
      course_offering_id: section,
    });
    expect(res.status).toBe(201);
    registrationId = (res.body as { id: string }).id;
    expect((res.body as { status: string }).status).toBe("pending");

    const other = await createOffering(semesterId, courseId, "C", 30);
    const again = await send("post", "/v1/academics/registrations", "registrar", {
      student_id: activeStudent,
      course_offering_id: other,
    });
    expect(again.status).toBe(409);
  });

  it("refuses a course whose prerequisite is not completed, and allows it after completion", async () => {
    const section = await createOffering(semesterId, gated, "A", 30);
    const blocked = await send("post", "/v1/academics/registrations", "registrar", {
      student_id: activeStudent,
      course_offering_id: section,
    });
    expect(blocked.status).toBe(422);
    expect(JSON.stringify(blocked.body)).toContain("MATH100");

    const completed = await send(
      "post",
      `/v1/academics/students/${activeStudent}/completions`,
      "registrar",
      {
        course_id: prereqCourse,
        completed_on: day(-200),
      },
    );
    expect(completed.status).toBe(201);
    const allowed = await send("post", "/v1/academics/registrations", "registrar", {
      student_id: activeStudent,
      course_offering_id: section,
    });
    expect(allowed.status).toBe(201);
  });

  it("refuses a section that is full", async () => {
    const full = await createOffering(semesterId, await createCourse("HIS210", 1), "A", 0);
    const res = await send("post", "/v1/academics/registrations", "registrar", {
      student_id: activeStudent,
      course_offering_id: full,
    });
    expect(res.status).toBe(422);
  });

  it("refuses a registration that would go over the semester credit limit", async () => {
    // Semester limit is 7 credits. The student already has 3 + 3 + 1 = 7 across the rows above.
    const extra = await createOffering(semesterId, await createCourse("ART220", 3), "A", 30);
    const res = await send("post", "/v1/academics/registrations", "registrar", {
      student_id: activeStudent,
      course_offering_id: extra,
    });
    expect(res.status).toBe(422);
  });

  it("approves a pending registration and keeps the history", async () => {
    const res = await send(
      "post",
      `/v1/academics/registrations/${registrationId}/approve`,
      "registrar",
      {
        reason: "fee cleared",
      },
    );
    expect(res.status).toBe(200);
    expect((res.body as { status: string }).status).toBe("approved");

    const list = await send(
      "get",
      `/v1/academics/registrations?student_id=${activeStudent}`,
      "registrar",
    );
    const body = list.body as { history: Array<{ to_status: string; reason: string | null }> };
    expect(
      body.history.some((row) => row.to_status === "approved" && row.reason === "fee cleared"),
    ).toBe(true);
  });

  it("drops a registration while the window is open, and records it", async () => {
    const res = await send(
      "post",
      `/v1/academics/registrations/${registrationId}/drop`,
      "registrar",
      {
        reason: "changed elective",
      },
    );
    expect(res.status).toBe(200);
    expect((res.body as { status: string }).status).toBe("dropped");
  });

  it("refuses an approval for a role without registration permission", async () => {
    const res = await send(
      "post",
      `/v1/academics/registrations/${registrationId}/approve`,
      "officer",
    );
    expect(res.status).toBe(403);
  });
});
