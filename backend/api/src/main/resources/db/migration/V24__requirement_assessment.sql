-- Extensión aditiva. Las filas históricas conservan puntuaciones y rúbricas originales.
ALTER TABLE screening_requests
    ADD COLUMN formula_version varchar(32),
    ADD COLUMN evidence_coverage numeric(5,4) CHECK (evidence_coverage BETWEEN 0 AND 1),
    ADD COLUMN required_pending integer CHECK (required_pending >= 0);
ALTER TABLE screening_answers
    ADD COLUMN assessment varchar(16) CHECK (assessment IN ('MET','PARTIAL','NOT_MET','UNKNOWN'));

CREATE TABLE criterion_reviews (
    id uuid PRIMARY KEY,
    request_id uuid NOT NULL,
    question_key varchar(16) NOT NULL,
    assessment varchar(16) NOT NULL CHECK (assessment IN ('MET','PARTIAL','NOT_MET','UNKNOWN')),
    note varchar(1500) NOT NULL CHECK (length(trim(note)) > 0),
    reviewer_id uuid NOT NULL REFERENCES users(id),
    reviewed_at timestamptz NOT NULL,
    FOREIGN KEY(request_id,question_key) REFERENCES screening_answers(request_id,question_key) ON DELETE CASCADE
);
CREATE INDEX ix_criterion_reviews_request ON criterion_reviews(request_id, reviewed_at DESC);
