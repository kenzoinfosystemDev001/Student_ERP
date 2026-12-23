import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, withTenantTransaction } from "../src/index.js";
import { startTestDatabase, type TestDatabase } from "./harness.js";

/**
 * Admissions and student information system (migration 0004). Runs against real PostgreSQL as the
 * runtime role (erp_app). Integrity rules are checked in the database, not in mocks.
 */

const OPERATOR = "admissions-test";
const CORRELATION = "admissions-tests";

let db: TestDatabase;
let platform: pg.Pool;
let appPool: pg.Pool;

interface Tenant {
  id: string;
  campusA: string;
  campusB: string;
  deptA: string;
  deptB: string;
  year: string;
  session: string;
  offeringA: string;
  offeringB: string;
  applicant: string;
  user: string;
}

async function provisionActive(slug: string): Promise<string> {
  const created = await platform.query<{ id: string }>(
    "SELECT provision_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id",
    [
      slug,
      `Admissions ${slug}`,
      "Asia/Kolkata",
      "en-IN",
      "INR",
      OPERATOR,
      "admissions test",
      CORRELATION,
    ],
  );
  const id = created.rows[0]?.id;
  if (id === undefined) throw new Error("provision_tenant returned no id");
  await platform.query("SELECT set_tenant_status($1,'active',$2,$3,$4)", [
    id,
    OPERATOR,
    "admissions test",
    CORRELATION,
  ]);
  return id;
}

function inTenant<T>(tenantId: string, work: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  return withTenantTransaction(appPool, tenantId, work);
}

async function expectCode(work: Promise<unknown>, code: string): Promise<void> {
  try {
    await work;
  } catch (err) {
    expect((err as { code?: string }).code).toBe(code);
    return;
  }
  throw new Error(`expected SQLSTATE ${code}, but the operation succeeded`);
}

async function createUser(tenantId: string, email: string): Promise<string> {
  const id = randomUUID();
  await inTenant(tenantId, async (tx) => {
    await tx.query(
      "INSERT INTO users (id, email, display_name, status) VALUES ($1,$2,$3,'active')",
      [id, email, email],
    );
    await tx.query(
      "INSERT INTO institution_memberships (tenant_id, user_id, status) VALUES ($1,$2,'active')",
      [tenantId, id],
    );
  });
  return id;
}

async function seedTenant(slug: string): Promise<Tenant> {
  const id = await provisionActive(slug);
  const user = await createUser(id, `admin@${slug}.test`);
  return inTenant(id, async (tx) => {
    const campusA = (
      await tx.query<{ id: string }>(
        "INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'MAIN','Main') RETURNING id",
        [id],
      )
    ).rows[0]?.id;
    const campusB = (
      await tx.query<{ id: string }>(
        "INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'NORTH','North') RETURNING id",
        [id],
      )
    ).rows[0]?.id;
    const deptA = (
      await tx.query<{ id: string }>(
        "INSERT INTO departments (tenant_id, campus_id, code, name) VALUES ($1,$2,'CSE','CSE') RETURNING id",
        [id, campusA],
      )
    ).rows[0]?.id;
    const deptB = (
      await tx.query<{ id: string }>(
        "INSERT INTO departments (tenant_id, campus_id, code, name) VALUES ($1,$2,'CSE','CSE') RETURNING id",
        [id, campusB],
      )
    ).rows[0]?.id;
    const year = (
      await tx.query<{ id: string }>(
        "INSERT INTO academic_years (tenant_id, code, starts_on, ends_on, status) VALUES ($1,'2027-28','2027-06-01','2028-05-31','open') RETURNING id",
        [id],
      )
    ).rows[0]?.id;
    const session = (
      await tx.query<{ id: string }>(
        `INSERT INTO admission_sessions (tenant_id, academic_year_id, code, name, status, currency,
           application_opens_on, application_closes_on)
         VALUES ($1,$2,'UG-2027','Undergraduate 2027-28','open','INR',
           current_date - 1, current_date + 30) RETURNING id`,
        [id, year],
      )
    ).rows[0]?.id;
    const offeringA = (
      await tx.query<{ id: string }>(
        `INSERT INTO admission_offerings (tenant_id, admission_session_id, campus_id, department_id,
           code, name, program_level, seats_total, application_fee_minor)
         VALUES ($1,$2,$3,$4,'BTECH-CSE','B.Tech CSE','undergraduate',60,50000) RETURNING id`,
        [id, session, campusA, deptA],
      )
    ).rows[0]?.id;
    const offeringB = (
      await tx.query<{ id: string }>(
        `INSERT INTO admission_offerings (tenant_id, admission_session_id, campus_id, department_id,
           code, name, program_level, seats_total)
         VALUES ($1,$2,$3,$4,'BTECH-CSE-N','B.Tech CSE North','undergraduate',40) RETURNING id`,
        [id, session, campusB, deptB],
      )
    ).rows[0]?.id;
    const applicant = (
      await tx.query<{ id: string }>(
        `INSERT INTO applicants (tenant_id, first_name, last_name, email, mobile)
         VALUES ($1,'Asha','Rao',$2,'+919876543210') RETURNING id`,
        [id, `asha@${slug}.test`],
      )
    ).rows[0]?.id;
    return {
      id,
      campusA: must(campusA),
      campusB: must(campusB),
      deptA: must(deptA),
      deptB: must(deptB),
      year: must(year),
      session: must(session),
      offeringA: must(offeringA),
      offeringB: must(offeringB),
      applicant: must(applicant),
      user,
    };
  });
}

function must(value: string | undefined): string {
  if (value === undefined) throw new Error("expected an inserted id");
  return value;
}

function applicationNumber(): string {
  return `APP-${randomUUID().slice(0, 8).toUpperCase()}`;
}

async function createDraft(t: Tenant, applicantId: string, sessionId = t.session): Promise<string> {
  return inTenant(t.id, async (tx) => {
    const row = await tx.query<{ id: string }>(
      `INSERT INTO admission_applications (tenant_id, application_number, applicant_id, admission_session_id)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [t.id, applicationNumber(), applicantId, sessionId],
    );
    return must(row.rows[0]?.id);
  });
}

async function addChoice(
  t: Tenant,
  appId: string,
  offeringId: string,
  rank: number,
): Promise<void> {
  await inTenant(t.id, (tx) =>
    tx.query(
      `INSERT INTO application_program_choices (tenant_id, application_id, admission_session_id, offering_id, preference_rank)
       SELECT $1, a.id, a.admission_session_id, $3, $4 FROM admission_applications a WHERE a.id = $2`,
      [t.id, appId, offeringId, rank],
    ),
  );
}

async function setStatus(t: Tenant, appId: string, status: string, actor?: string): Promise<void> {
  await inTenant(t.id, async (tx) => {
    if (actor !== undefined) {
      await tx.query("SELECT set_config('app.actor_user_id', $1, true)", [actor]);
      await tx.query("SELECT set_config('app.change_reason', 'test step', true)");
    }
    await tx.query("UPDATE admission_applications SET status = $1 WHERE id = $2", [status, appId]);
  });
}

const CONFIRMED_PATH = [
  "SUBMITTED",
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

async function walk(t: Tenant, appId: string, path: readonly string[]): Promise<void> {
  for (const status of path) {
    await setStatus(t, appId, status);
  }
}

async function statusOf(t: Tenant, appId: string): Promise<string> {
  return inTenant(t.id, async (tx) => {
    const row = await tx.query<{ status: string }>(
      "SELECT status FROM admission_applications WHERE id = $1",
      [appId],
    );
    return must(row.rows[0]?.status);
  });
}

beforeAll(async () => {
  db = await startTestDatabase();
  platform = createPool(db.platformUrl, 1);
  appPool = createPool(db.appUrl, 6);
});

afterAll(async () => {
  await appPool?.end();
  await platform?.end();
  await db?.stop();
});

describe("admission sessions and offerings", () => {
  let t: Tenant;

  beforeAll(async () => {
    t = await seedTenant("adm-sessions");
  });

  it("rejects an inverted application window", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_sessions (tenant_id, academic_year_id, code, name, currency,
             application_opens_on, application_closes_on)
           VALUES ($1,$2,'BAD-WINDOW','Bad window','INR', current_date + 5, current_date)`,
          [t.id, t.year],
        ),
      ),
      "23514",
    );
  });

  it("rejects a currency that is not an ISO code", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_sessions (tenant_id, academic_year_id, code, name, currency,
             application_opens_on, application_closes_on)
           VALUES ($1,$2,'BAD-CUR','Bad currency','in1', current_date, current_date + 1)`,
          [t.id, t.year],
        ),
      ),
      "23514",
    );
  });

  it("allows several sessions for one academic year with distinct codes", async () => {
    await inTenant(t.id, (tx) =>
      tx.query(
        `INSERT INTO admission_sessions (tenant_id, academic_year_id, code, name, currency,
           application_opens_on, application_closes_on)
         VALUES ($1,$2,'PG-2027','Postgraduate 2027-28','INR', current_date, current_date + 10)`,
        [t.id, t.year],
      ),
    );
  });

  it("rejects an offering whose department belongs to a different campus", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_offerings (tenant_id, admission_session_id, campus_id, department_id,
             code, name, program_level, seats_total)
           VALUES ($1,$2,$3,$4,'MISMATCH','Mismatch','undergraduate',10)`,
          [t.id, t.session, t.campusA, t.deptB],
        ),
      ),
      "23503",
    );
  });

  it("rejects an unknown programme level and negative seats", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_offerings (tenant_id, admission_session_id, campus_id, department_id,
             code, name, program_level, seats_total)
           VALUES ($1,$2,$3,$4,'LEVEL','Level','kindergarten',10)`,
          [t.id, t.session, t.campusA, t.deptA],
        ),
      ),
      "23514",
    );
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_offerings (tenant_id, admission_session_id, campus_id, department_id,
             code, name, program_level, seats_total)
           VALUES ($1,$2,$3,$4,'NEG','Negative','undergraduate',-1)`,
          [t.id, t.session, t.campusA, t.deptA],
        ),
      ),
      "23514",
    );
  });

  it("rejects a duplicate offering code within one session", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_offerings (tenant_id, admission_session_id, campus_id, department_id,
             code, name, program_level, seats_total)
           VALUES ($1,$2,$3,$4,'BTECH-CSE','Duplicate','undergraduate',10)`,
          [t.id, t.session, t.campusA, t.deptA],
        ),
      ),
      "23505",
    );
  });
});

describe("applications: creation, duplicates and programme choices", () => {
  let t: Tenant;

  beforeAll(async () => {
    t = await seedTenant("adm-apps");
  });

  it("requires every new application to start as DRAFT", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_applications (tenant_id, application_number, applicant_id, admission_session_id, status, submitted_at)
           VALUES ($1,'APP-EARLY',$2,$3,'ELIGIBLE', now())`,
          [t.id, t.applicant, t.session],
        ),
      ),
      "23514",
    );
  });

  it("records the DRAFT creation in the status history", async () => {
    const appId = await createDraft(t, t.applicant);
    const rows = await inTenant(
      t.id,
      async (tx) =>
        (
          await tx.query<{ from_status: string | null; to_status: string }>(
            "SELECT from_status, to_status FROM admission_status_history WHERE application_id = $1",
            [appId],
          )
        ).rows,
    );
    expect(rows).toEqual([{ from_status: null, to_status: "DRAFT" }]);
  });

  it("blocks a second open application for the same applicant and session", async () => {
    const applicant = (await seedApplicant(t, "dup-open")).id;
    await createDraft(t, applicant);
    await expectCode(createDraft(t, applicant), "23505");
  });

  it("allows reapplication after a withdrawn application in the same session", async () => {
    const applicant = (await seedApplicant(t, "reapply")).id;
    const first = await createDraft(t, applicant);
    await setStatus(t, first, "WITHDRAWN");
    await expect(createDraft(t, applicant)).resolves.toEqual(expect.any(String));
  });

  it("rejects a malformed application number", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_applications (tenant_id, application_number, applicant_id, admission_session_id)
           VALUES ($1,'lower case',$2,$3)`,
          [t.id, t.applicant, t.session],
        ),
      ),
      "23514",
    );
  });

  it("limits programme preferences to ranks 1 to 10 without duplicates", async () => {
    const appId = await createDraft(t, (await seedApplicant(t, "rank-a")).id);
    await addChoice(t, appId, t.offeringA, 1);
    await expectCode(addChoice(t, appId, t.offeringB, 1), "23505");
    await expectCode(addChoice(t, appId, t.offeringB, 11), "23514");
    await expectCode(addChoice(t, appId, t.offeringA, 2), "23505");
  });

  it("rejects a programme choice from another admission session", async () => {
    const other = await inTenant(t.id, async (tx) => {
      const row = await tx.query<{ id: string }>(
        `INSERT INTO admission_sessions (tenant_id, academic_year_id, code, name, currency,
           application_opens_on, application_closes_on)
         VALUES ($1,$2,'OTHER-SESSION','Other session','INR', current_date, current_date + 5) RETURNING id`,
        [t.id, t.year],
      );
      return must(row.rows[0]?.id);
    });
    const otherOffering = await inTenant(t.id, async (tx) => {
      const row = await tx.query<{ id: string }>(
        `INSERT INTO admission_offerings (tenant_id, admission_session_id, campus_id, department_id,
           code, name, program_level, seats_total)
         VALUES ($1,$2,$3,$4,'OTHER-OFF','Other offering','undergraduate',5) RETURNING id`,
        [t.id, other, t.campusA, t.deptA],
      );
      return must(row.rows[0]?.id);
    });
    const appId = await createDraft(t, (await seedApplicant(t, "cross-session")).id);
    await expectCode(addChoice(t, appId, otherOffering, 1), "23503");
  });

  it("refuses submission without a programme choice", async () => {
    const appId = await createDraft(t, (await seedApplicant(t, "no-choice")).id);
    await expectCode(setStatus(t, appId, "SUBMITTED"), "23514");
  });

  it("locks programme choices once the application is submitted", async () => {
    const appId = await createDraft(t, (await seedApplicant(t, "locked")).id);
    await addChoice(t, appId, t.offeringA, 1);
    await setStatus(t, appId, "SUBMITTED");
    await expectCode(addChoice(t, appId, t.offeringB, 2), "23514");
  });

  it("sets submitted_at on submission", async () => {
    const appId = await createDraft(t, (await seedApplicant(t, "stamp")).id);
    await addChoice(t, appId, t.offeringA, 1);
    await setStatus(t, appId, "SUBMITTED");
    const submitted = await inTenant(t.id, async (tx) => {
      const row = await tx.query<{ submitted_at: Date | null }>(
        "SELECT submitted_at FROM admission_applications WHERE id = $1",
        [appId],
      );
      return row.rows[0]?.submitted_at ?? null;
    });
    expect(submitted).toBeInstanceOf(Date);
  });

  it("refuses submission when the session is closed or outside its window", async () => {
    const closed = await inTenant(t.id, async (tx) => {
      const row = await tx.query<{ id: string }>(
        `INSERT INTO admission_sessions (tenant_id, academic_year_id, code, name, status, currency,
           application_opens_on, application_closes_on)
         VALUES ($1,$2,'CLOSED-SESSION','Closed','closed','INR', current_date - 30, current_date - 1) RETURNING id`,
        [t.id, t.year],
      );
      return must(row.rows[0]?.id);
    });
    const closedOffering = await inTenant(t.id, async (tx) => {
      const row = await tx.query<{ id: string }>(
        `INSERT INTO admission_offerings (tenant_id, admission_session_id, campus_id, department_id,
           code, name, program_level, seats_total)
         VALUES ($1,$2,$3,$4,'CLOSED-OFF','Closed offering','undergraduate',5) RETURNING id`,
        [t.id, closed, t.campusA, t.deptA],
      );
      return must(row.rows[0]?.id);
    });
    const appId = await createDraft(t, (await seedApplicant(t, "late")).id, closed);
    await addChoice(t, appId, closedOffering, 1);
    await expectCode(setStatus(t, appId, "SUBMITTED"), "23514");
  });
});

async function seedApplicant(t: Tenant, label: string): Promise<{ id: string }> {
  return inTenant(t.id, async (tx) => {
    const row = await tx.query<{ id: string }>(
      `INSERT INTO applicants (tenant_id, first_name, last_name, email)
       VALUES ($1,'Test',$2,$3) RETURNING id`,
      [t.id, label, `${label}-${randomUUID().slice(0, 6)}@${t.id.slice(0, 8)}.test`],
    );
    return { id: must(row.rows[0]?.id) };
  });
}

describe("application status engine", () => {
  let t: Tenant;

  beforeAll(async () => {
    t = await seedTenant("adm-status");
  });

  async function submittedApp(label: string): Promise<string> {
    const applicant = await seedApplicant(t, label);
    const appId = await createDraft(t, applicant.id);
    await addChoice(t, appId, t.offeringA, 1);
    return appId;
  }

  it("follows the confirmation path and records every step with the acting user", async () => {
    const appId = await submittedApp("full-path");
    for (const status of CONFIRMED_PATH.slice(0, 3)) {
      await setStatus(t, appId, status, t.user);
    }
    await walk(t, appId, CONFIRMED_PATH.slice(3));
    expect(await statusOf(t, appId)).toBe("ADMISSION_CONFIRMED");

    const history = await inTenant(
      t.id,
      async (tx) =>
        (
          await tx.query<{ to_status: string; actor_user_id: string | null }>(
            "SELECT to_status, actor_user_id FROM admission_status_history WHERE application_id = $1 ORDER BY occurred_at, id",
            [appId],
          )
        ).rows,
    );
    expect(history.map((h) => h.to_status)).toEqual(["DRAFT", ...CONFIRMED_PATH]);
    // The first three steps were made with an acting user; the DRAFT row has none.
    expect(history[0]?.actor_user_id).toBeNull();
    expect(history[2]?.actor_user_id).toBe(t.user);
  });

  it("rejects a status that skips mandatory steps", async () => {
    const appId = await submittedApp("skip");
    await expectCode(setStatus(t, appId, "SELECTED"), "23514");
    await expectCode(setStatus(t, appId, "ENROLLED"), "23514");
    expect(await statusOf(t, appId)).toBe("DRAFT");
  });

  it("allows an authorised override from INELIGIBLE back to ELIGIBLE", async () => {
    const appId = await submittedApp("override");
    await walk(t, appId, [
      "SUBMITTED",
      "DOCUMENTS_PENDING",
      "UNDER_VERIFICATION",
      "ELIGIBILITY_PENDING",
      "INELIGIBLE",
      "ELIGIBLE",
    ]);
    expect(await statusOf(t, appId)).toBe("ELIGIBLE");
  });

  it("does not allow any move out of a terminal status", async () => {
    const appId = await submittedApp("terminal");
    await setStatus(t, appId, "WITHDRAWN");
    await expectCode(setStatus(t, appId, "DRAFT"), "23514");
    await expectCode(setStatus(t, appId, "SUBMITTED"), "23514");
  });

  it("refuses ENROLLED without an enrollment record", async () => {
    const appId = await submittedApp("no-enrol");
    await walk(t, appId, CONFIRMED_PATH);
    await expectCode(setStatus(t, appId, "ENROLLED"), "23514");
  });

  it("does not allow the runtime role to change identifiers after creation", async () => {
    const appId = await submittedApp("immutable");
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query("UPDATE admission_applications SET admission_session_id = $1 WHERE id = $2", [
          t.session,
          appId,
        ]),
      ),
      "42501",
    );
  });

  it("does not allow the runtime role to edit or delete status history", async () => {
    const appId = await submittedApp("history-immutable");
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          "UPDATE admission_status_history SET to_status = 'ENROLLED' WHERE application_id = $1",
          [appId],
        ),
      ),
      "42501",
    );
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query("DELETE FROM admission_status_history WHERE application_id = $1", [appId]),
      ),
      "42501",
    );
  });
});

describe("applicants and enquiries", () => {
  let t: Tenant;

  beforeAll(async () => {
    t = await seedTenant("adm-enquiry");
  });

  it("stores applicant email normalised and unique within an institution", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          "INSERT INTO applicants (tenant_id, first_name, last_name, email) VALUES ($1,'A','B','Mixed@Case.test')",
          [t.id],
        ),
      ),
      "23514",
    );
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          "INSERT INTO applicants (tenant_id, first_name, last_name, email) VALUES ($1,'A','B',$2)",
          [t.id, `asha@adm-enquiry.test`],
        ),
      ),
      "23505",
    );
  });

  it("requires a phone or email and a known source", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          "INSERT INTO admission_enquiries (tenant_id, first_name, last_name, source) VALUES ($1,'No','Contact','website')",
          [t.id],
        ),
      ),
      "23514",
    );
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          "INSERT INTO admission_enquiries (tenant_id, first_name, last_name, email, source) VALUES ($1,'Bad','Source','bad@adm-enquiry.test','newspaper')",
          [t.id],
        ),
      ),
      "23514",
    );
  });

  it("rejects a preferred programme with no session", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_enquiries (tenant_id, first_name, last_name, email, source, offering_id)
           VALUES ($1,'Pref','Program','pref@adm-enquiry.test','website',$2)`,
          [t.id, t.offeringA],
        ),
      ),
      "23514",
    );
  });

  it("requires the assigned counsellor to be a member of the same institution", async () => {
    const other = await seedTenant("adm-enquiry-other");
    const otherMembership = await inTenant(other.id, async (tx) => {
      const row = await tx.query<{ id: string }>(
        "SELECT id FROM institution_memberships WHERE tenant_id = $1 LIMIT 1",
        [other.id],
      );
      return must(row.rows[0]?.id);
    });
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          `INSERT INTO admission_enquiries (tenant_id, first_name, last_name, email, source, counsellor_membership_id)
           VALUES ($1,'Assign','Cross','assign@adm-enquiry.test','referral',$2)`,
          [t.id, otherMembership],
        ),
      ),
      "23503",
    );
  });

  it("keeps enquiries invisible to another institution", async () => {
    const other = await seedTenant("adm-enquiry-iso");
    await inTenant(t.id, (tx) =>
      tx.query(
        "INSERT INTO admission_enquiries (tenant_id, first_name, last_name, email, source) VALUES ($1,'Visible','Only','visible@adm-enquiry.test','website')",
        [t.id],
      ),
    );
    const seen = await inTenant(
      other.id,
      async (tx) =>
        (await tx.query<{ n: string }>("SELECT count(*)::text AS n FROM admission_enquiries"))
          .rows[0]?.n,
    );
    expect(seen).toBe("0");
  });
});

describe("identifier counters", () => {
  let t: Tenant;

  beforeAll(async () => {
    t = await seedTenant("adm-counters");
  });

  it("issues consecutive values in one scope", async () => {
    const values: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      values.push(
        await inTenant(t.id, async (tx) => {
          const row = await tx.query<{ v: string }>(
            "SELECT erp_private.next_identifier_value('student_number:test') AS v",
          );
          return must(row.rows[0]?.v);
        }),
      );
    }
    expect(values).toEqual(["1", "2", "3"]);
  });

  it("never issues a duplicate value under concurrent requests", async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        inTenant(t.id, async (tx) => {
          const row = await tx.query<{ v: string }>(
            "SELECT erp_private.next_identifier_value('student_number:race') AS v",
          );
          return must(row.rows[0]?.v);
        }),
      ),
    );
    expect(new Set(results).size).toBe(12);
    expect(results.map(Number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
  });
});

async function confirmedApplication(
  t: Tenant,
  label: string,
): Promise<{ appId: string; applicantId: string }> {
  const applicant = await seedApplicant(t, label);
  const appId = await createDraft(t, applicant.id);
  await addChoice(t, appId, t.offeringA, 1);
  await walk(t, appId, CONFIRMED_PATH);
  return { appId, applicantId: applicant.id };
}

async function enrolInTx(
  tx: pg.PoolClient,
  t: Tenant,
  appId: string,
  applicantId: string,
  studentNumber: string,
): Promise<string> {
  const student = await tx.query<{ id: string }>(
    `INSERT INTO students (tenant_id, student_number, origin_applicant_id, first_name, last_name)
     VALUES ($1,$2,$3,'Asha','Rao') RETURNING id`,
    [t.id, studentNumber, applicantId],
  );
  const studentId = must(student.rows[0]?.id);
  await tx.query(
    `INSERT INTO student_enrollments (tenant_id, student_id, applicant_id, admission_application_id,
       admission_session_id, offering_id)
     SELECT $1, $2, a.applicant_id, a.id, a.admission_session_id, $3
     FROM admission_applications a WHERE a.id = $4`,
    [t.id, studentId, t.offeringA, appId],
  );
  await tx.query("UPDATE admission_applications SET status = 'ENROLLED' WHERE id = $1", [appId]);
  return studentId;
}

describe("enrollment transaction", () => {
  let t: Tenant;

  beforeAll(async () => {
    t = await seedTenant("adm-enrol");
  });

  it("creates the student, enrollment and ENROLLED status together", async () => {
    const { appId, applicantId } = await confirmedApplication(t, "enrol-ok");
    const studentId = await inTenant(t.id, (tx) =>
      enrolInTx(tx, t, appId, applicantId, "STU-OK-1"),
    );
    expect(studentId).toEqual(expect.any(String));
    expect(await statusOf(t, appId)).toBe("ENROLLED");
  });

  it("refuses enrollment before admission confirmation", async () => {
    const applicant = await seedApplicant(t, "not-confirmed");
    const appId = await createDraft(t, applicant.id);
    await addChoice(t, appId, t.offeringA, 1);
    await setStatus(t, appId, "SUBMITTED");
    await expectCode(
      inTenant(t.id, (tx) => enrolInTx(tx, t, appId, applicant.id, "STU-EARLY")),
      "23514",
    );
  });

  it("rolls back the student when the enrollment step fails", async () => {
    const { applicantId } = await confirmedApplication(t, "rollback");
    await expectCode(
      inTenant(t.id, async (tx) => {
        await tx.query(
          "INSERT INTO students (tenant_id, student_number, origin_applicant_id, first_name, last_name) VALUES ($1,'STU-RB-1',$2,'R','B')",
          [t.id, applicantId],
        );
        // The application does not exist, so the enrollment fails after the student insert.
        const studentRow = await tx.query<{ id: string }>(
          "SELECT id FROM students WHERE student_number = 'STU-RB-1' AND tenant_id = $1",
          [t.id],
        );
        await tx.query(
          `INSERT INTO student_enrollments (tenant_id, student_id, applicant_id, admission_application_id,
             admission_session_id, offering_id)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [t.id, must(studentRow.rows[0]?.id), applicantId, randomUUID(), t.session, t.offeringA],
        );
      }),
      // The status trigger sees no ADMISSION_CONFIRMED application and rejects the row first.
      "23514",
    );
    const remaining = await inTenant(
      t.id,
      async (tx) =>
        (
          await tx.query<{ n: string }>(
            "SELECT count(*)::text AS n FROM students WHERE student_number = 'STU-RB-1'",
          )
        ).rows[0]?.n,
    );
    expect(remaining).toBe("0");
  });

  it("refuses a student that ends the transaction without an enrollment", async () => {
    const { applicantId } = await confirmedApplication(t, "orphan");
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          "INSERT INTO students (tenant_id, student_number, origin_applicant_id, first_name, last_name) VALUES ($1,'STU-ORPHAN',$2,'O','P')",
          [t.id, applicantId],
        ),
      ),
      "23514",
    );
  });

  it("allows only one student per applicant", async () => {
    const { appId, applicantId } = await confirmedApplication(t, "dup-student");
    await inTenant(t.id, (tx) => enrolInTx(tx, t, appId, applicantId, "STU-DUP-1"));
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query(
          "INSERT INTO students (tenant_id, student_number, origin_applicant_id, first_name, last_name) VALUES ($1,'STU-DUP-2',$2,'D','U')",
          [t.id, applicantId],
        ),
      ),
      "23505",
    );
  });

  it("allows only one enrollment per admission application under concurrent requests", async () => {
    const { appId, applicantId } = await confirmedApplication(t, "race");
    const attempts = await Promise.allSettled([
      inTenant(t.id, (tx) => enrolInTx(tx, t, appId, applicantId, "STU-RACE-A")),
      inTenant(t.id, (tx) => enrolInTx(tx, t, appId, applicantId, "STU-RACE-B")),
    ]);
    const fulfilled = attempts.filter((a) => a.status === "fulfilled");
    const rejected = attempts.filter((a) => a.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const count = await inTenant(
      t.id,
      async (tx) =>
        (
          await tx.query<{ n: string }>(
            "SELECT count(*)::text AS n FROM student_enrollments WHERE admission_application_id = $1",
            [appId],
          )
        ).rows[0]?.n,
    );
    expect(count).toBe("1");
  });

  it("refuses an enrollment whose applicant is not the student's origin applicant", async () => {
    // A student created for one applicant (no enrollment yet) must not be enrolled through
    // another applicant's confirmed application.
    const stranger = await seedApplicant(t, "link-owner");
    const second = await confirmedApplication(t, "link-b");
    await expectCode(
      inTenant(t.id, async (tx) => {
        const student = await tx.query<{ id: string }>(
          `INSERT INTO students (tenant_id, student_number, origin_applicant_id, first_name, last_name)
           VALUES ($1,'STU-LINK-1',$2,'L','K') RETURNING id`,
          [t.id, stranger.id],
        );
        await tx.query(
          `INSERT INTO student_enrollments (tenant_id, student_id, applicant_id, admission_application_id,
             admission_session_id, offering_id)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            t.id,
            must(student.rows[0]?.id),
            second.applicantId,
            second.appId,
            t.session,
            t.offeringA,
          ],
        );
      }),
      "23503",
    );
  });
});

describe("student lifecycle and history", () => {
  let t: Tenant;
  let studentId: string;

  beforeAll(async () => {
    t = await seedTenant("adm-lifecycle");
    const { appId, applicantId } = await confirmedApplication(t, "lifecycle");
    studentId = await inTenant(t.id, (tx) => enrolInTx(tx, t, appId, applicantId, "STU-LIFE-1"));
  });

  async function studentStatus(): Promise<string> {
    return inTenant(t.id, async (tx) =>
      must(
        (
          await tx.query<{ status: string }>("SELECT status FROM students WHERE id = $1", [
            studentId,
          ])
        ).rows[0]?.status,
      ),
    );
  }

  it("starts as ADMITTED and moves along permitted transitions", async () => {
    expect(await studentStatus()).toBe("ADMITTED");
    await inTenant(t.id, (tx) =>
      tx.query("UPDATE students SET status = 'ACTIVE' WHERE id = $1", [studentId]),
    );
    await inTenant(t.id, (tx) =>
      tx.query("UPDATE students SET status = 'ON_LEAVE' WHERE id = $1", [studentId]),
    );
    await inTenant(t.id, (tx) =>
      tx.query("UPDATE students SET status = 'ACTIVE' WHERE id = $1", [studentId]),
    );
    expect(await studentStatus()).toBe("ACTIVE");
  });

  it("refuses a status jump that is not in the transition table", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query("UPDATE students SET status = 'ALUMNI' WHERE id = $1", [studentId]),
      ),
      "23514",
    );
  });

  it("keeps student status history and makes it read-only for the runtime role", async () => {
    const rows = await inTenant(
      t.id,
      async (tx) =>
        (
          await tx.query<{ to_status: string }>(
            "SELECT to_status FROM student_status_history WHERE student_id = $1 ORDER BY occurred_at, id",
            [studentId],
          )
        ).rows,
    );
    expect(rows.map((r) => r.to_status)).toEqual(["ADMITTED", "ACTIVE", "ON_LEAVE", "ACTIVE"]);
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query("DELETE FROM student_status_history WHERE student_id = $1", [studentId]),
      ),
      "42501",
    );
  });

  it("records profile changes append-only", async () => {
    await inTenant(t.id, (tx) =>
      tx.query(
        "INSERT INTO student_profile_history (tenant_id, student_id, field_name, old_value, new_value, reason) VALUES ($1,$2,'last_name','Rao','Rao-Kumar','marriage name')",
        [t.id, studentId],
      ),
    );
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query("UPDATE student_profile_history SET new_value = 'x' WHERE student_id = $1", [
          studentId,
        ]),
      ),
      "42501",
    );
  });

  it("does not let the runtime role change a student's enrollment linkage", async () => {
    await expectCode(
      inTenant(t.id, (tx) =>
        tx.query("UPDATE students SET origin_applicant_id = $1 WHERE id = $2", [
          randomUUID(),
          studentId,
        ]),
      ),
      "42501",
    );
  });
});

describe("tenant isolation for admissions and SIS", () => {
  let a: Tenant;
  let b: Tenant;
  let aApplication: string;
  let aStudent: string;

  beforeAll(async () => {
    a = await seedTenant("adm-iso-a");
    b = await seedTenant("adm-iso-b");
    const applicant = await seedApplicant(a, "iso-a");
    aApplication = await createDraft(a, applicant.id);
    await addChoice(a, aApplication, a.offeringA, 1);
    const confirmed = await confirmedApplication(a, "iso-a-student");
    aStudent = await inTenant(a.id, (tx) =>
      enrolInTx(tx, a, confirmed.appId, confirmed.applicantId, "STU-ISO-A"),
    );
  });

  it("hides another institution's applications and students from reads", async () => {
    const counts = await inTenant(b.id, async (tx) => {
      const apps = await tx.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM admission_applications WHERE id = $1",
        [aApplication],
      );
      const students = await tx.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM students WHERE id = $1",
        [aStudent],
      );
      return [apps.rows[0]?.n, students.rows[0]?.n];
    });
    expect(counts).toEqual(["0", "0"]);
  });

  it("does not let an institution change another institution's application", async () => {
    const result = await inTenant(b.id, (tx) =>
      tx.query("UPDATE admission_applications SET status = 'WITHDRAWN' WHERE id = $1", [
        aApplication,
      ]),
    );
    expect(result.rowCount).toBe(0);
    expect(await statusOf(a, aApplication)).toBe("DRAFT");
  });

  it("does not let an institution attach its own record to another institution's applicant", async () => {
    await expectCode(
      inTenant(b.id, (tx) =>
        tx.query(
          `INSERT INTO admission_applications (tenant_id, application_number, applicant_id, admission_session_id)
           VALUES ($1,'APP-CROSS',$2,$3)`,
          [b.id, a.applicant, b.session],
        ),
      ),
      "23503",
    );
  });

  it("does not let an institution enrol another institution's student", async () => {
    // Row-level security hides a's student from b, so the lookup finds nothing and nothing is inserted.
    const inserted = await inTenant(b.id, (tx) =>
      tx.query(
        `INSERT INTO student_enrollments (tenant_id, student_id, applicant_id, admission_application_id,
           admission_session_id, offering_id)
         SELECT $1, s.id, s.origin_applicant_id, $3, $4, $5 FROM students s WHERE s.id = $2`,
        [b.id, aStudent, aApplication, b.session, b.offeringA],
      ),
    );
    expect(inserted.rowCount).toBe(0);
  });

  it("refuses a direct enrollment that points at another institution's student", async () => {
    const studentApplicant = await inTenant(a.id, async (tx) =>
      must(
        (
          await tx.query<{ origin_applicant_id: string }>(
            "SELECT origin_applicant_id FROM students WHERE id = $1",
            [aStudent],
          )
        ).rows[0]?.origin_applicant_id,
      ),
    );
    // Institution b cannot see a's application, so the status trigger rejects the row before any
    // foreign key is checked. Either way the row is refused.
    await expectCode(
      inTenant(b.id, (tx) =>
        tx.query(
          `INSERT INTO student_enrollments (tenant_id, student_id, applicant_id, admission_application_id,
             admission_session_id, offering_id)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [b.id, aStudent, studentApplicant, aApplication, b.session, b.offeringA],
        ),
      ),
      "23514",
    );
  });

  it("does not show the status history of another institution's application", async () => {
    const rows = await inTenant(
      b.id,
      async (tx) =>
        (
          await tx.query<{ n: string }>(
            "SELECT count(*)::text AS n FROM admission_status_history WHERE application_id = $1",
            [aApplication],
          )
        ).rows[0]?.n,
    );
    expect(rows).toBe("0");
  });
});
