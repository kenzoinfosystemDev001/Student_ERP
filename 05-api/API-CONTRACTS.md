# API Standards and Contract Catalogue

## 1. Base conventions

Base path: `/api/v1`

- HTTPS only outside local development.
- JSON request and response bodies.
- ISO 8601 timestamps with timezone.
- UUID identifiers.
- Cursor pagination for large collections.
- Allowlisted filters and sort fields.
- DTO/schema validation at the boundary.
- Stable error codes.
- Request correlation ID.
- Idempotency key for payment and other critical create operations.
- OpenAPI 3.x generated and checked in CI.

## 2. Tenant context

Tenant context is derived from authenticated identity and an authorized membership. A request may include a tenant selector only as a requested context; server must verify membership and resolve the authoritative tenant. Never trust `tenantId` from an arbitrary body.

## 3. Response envelope

```json
{
  "success": true,
  "data": {},
  "meta": {
    "requestId": "uuid",
    "nextCursor": null
  }
}
```

Error:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Submitted data is invalid",
    "details": [
      {"field": "email", "message": "Invalid email"}
    ]
  },
  "meta": {"requestId": "uuid"}
}
```

Do not return stack traces, SQL messages, secrets or internal infrastructure details.

## 4. Endpoint catalogue

### Auth and identity
- `GET /auth/me`
- `POST /auth/logout`
- `GET /users`
- `POST /users/invitations`
- `PATCH /users/{userId}`
- `GET /roles`
- `POST /roles`
- `PUT /roles/{roleId}/permissions`
- `POST /memberships/{membershipId}/roles`

Login, refresh and MFA flows should follow the selected OIDC provider's supported protocol rather than duplicating identity-provider functionality.

### Institution configuration
- `GET /institution`
- `PATCH /institution`
- `GET|POST /campuses`
- `GET|POST /departments`
- `GET|POST /programmes`
- `GET|POST /academic-years`
- `GET|POST /terms`
- `GET|POST /sections`

### Admissions
- `GET|POST /admissions/enquiries`
- `GET|POST /admissions/applications`
- `GET /admissions/applications/{applicationId}`
- `POST /admissions/applications/{applicationId}/documents`
- `POST /admissions/applications/{applicationId}/verify`
- `POST /admissions/applications/{applicationId}/decisions`
- `POST /admissions/merit-list-runs`
- `POST /admissions/offers`
- `POST /admissions/applications/{applicationId}/accept`

### Students
- `GET|POST /students`
- `GET|PATCH /students/{studentId}`
- `GET /students/{studentId}/history`
- `POST /students/{studentId}/status-transitions`
- `POST /students/{studentId}/transfers`
- `POST /students/import-jobs`

### Academics
- `GET|POST /courses`
- `GET|POST /curricula`
- `POST /curricula/{curriculumId}/publish`
- `GET|POST /course-offerings`
- `POST /course-registrations`
- `POST /course-registrations/{registrationId}/drop`
- `GET /students/{studentId}/credit-summary`

### Attendance and timetable
- `GET|POST /attendance/sessions`
- `POST /attendance/sessions/{sessionId}/records:bulkUpsert`
- `POST /attendance/sessions/{sessionId}/submit`
- `POST /attendance/corrections`
- `POST /attendance/corrections/{correctionId}/approve`
- `GET /attendance/reports`
- `GET|POST /timetables`
- `POST /timetables/{timetableId}/validate`
- `POST /timetables/{timetableId}/publish`

### Examinations
- `GET|POST /examinations`
- `POST /examinations/{examId}/registrations`
- `GET /examinations/{examId}/eligibility`
- `POST /examinations/{examId}/marks:bulkUpsert`
- `POST /examinations/{examId}/marks/submit`
- `POST /results/calculation-runs`
- `GET /results/calculation-runs/{runId}`
- `POST /results/calculation-runs/{runId}/approve`
- `POST /results/calculation-runs/{runId}/publish`
- `POST /results/{resultId}/revaluation-requests`

### Finance
- `GET|POST /fee-structures`
- `POST /fee-assignments`
- `GET|POST /invoices`
- `POST /payment-orders`
- `GET /payments/{paymentId}`
- `POST /webhooks/payments/{provider}`
- `POST /refund-requests`
- `GET /finance/ledger`
- `GET /finance/reconciliation-runs`

### Documents, notifications and reporting
- `POST /documents/upload-intents`
- `POST /documents/{documentId}/complete-upload`
- `GET /documents/{documentId}/download-url`
- `POST /certificates`
- `GET /notifications`
- `POST /notification-broadcasts`
- `POST /report-jobs`
- `GET /report-jobs/{jobId}`

## 5. Example: create student

Request:
```http
POST /api/v1/students
Authorization: Bearer <access-token>
Idempotency-Key: 6d0b...
Content-Type: application/json
```

```json
{
  "studentNumber": "STU-2027-00125",
  "firstName": "Asha",
  "lastName": "Sharma",
  "email": "asha@example.edu",
  "programmeId": "uuid",
  "campusId": "uuid",
  "academicYearId": "uuid"
}
```

Response:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "studentNumber": "STU-2027-00125",
    "status": "active"
  },
  "meta": {"requestId": "uuid"}
}
```

The server validates programme/campus/year tenant ownership and enrollment rules before commit.

## 6. Example: bulk attendance

Request:
```http
POST /api/v1/attendance/sessions/{sessionId}/records:bulkUpsert
Idempotency-Key: <unique-key>
```

```json
{
  "records": [
    {"studentId": "uuid-1", "status": "present"},
    {"studentId": "uuid-2", "status": "absent"}
  ]
}
```

Response:
```json
{
  "success": true,
  "data": {
    "sessionId": "uuid",
    "accepted": 2,
    "rejected": 0
  },
  "meta": {"requestId": "uuid"}
}
```

Bulk endpoints must define maximum batch size and return row-level errors where partial acceptance is supported. Prefer all-or-nothing semantics for operations whose partial completion would be confusing.

## 7. Payment webhook contract

- Verify provider signature against raw request body.
- Validate merchant/account mapping.
- Deduplicate provider event ID and transaction reference.
- Persist callback receipt before processing.
- Process in transaction or enqueue an idempotent job.
- Return provider-required acknowledgement promptly.
- Reconcile asynchronous or out-of-order events.
- Never accept a client redirect as authoritative payment confirmation.

## 8. Standard status codes

- `200` success
- `201` created
- `202` accepted for asynchronous processing
- `204` successful no-content
- `400` malformed request
- `401` unauthenticated
- `403` unauthorized
- `404` not found or intentionally concealed
- `409` state / uniqueness conflict
- `422` domain validation failure
- `429` rate limited
- `500` unexpected internal failure
- `503` temporary dependency/service unavailability

## 9. Contract quality

- Publish OpenAPI for every endpoint.
- Include request/response schemas and error cases.
- Add contract tests for critical integrations.
- Version breaking changes.
- Deprecate with notice and usage telemetry.
- Do not expose internal ORM models directly as API contracts.
