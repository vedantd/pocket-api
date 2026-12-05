-- Structured, service-specific benefit evidence. A missing item is unknown;
-- zero is an explicit reported value. Never store raw payer text or decimals.
-- Money is USD cents, coinsurance is basis points, visits are whole counts.
ALTER TABLE app.verifications ADD CONSTRAINT verification_kind_identity
  UNIQUE (organization_id,id,kind);
CREATE TABLE app.verification_benefit_items (
  organization_id uuid NOT NULL,
  verification_id uuid NOT NULL,
  verification_kind text NOT NULL DEFAULT 'BENEFITS' CHECK (verification_kind = 'BENEFITS'),
  metric text NOT NULL CHECK (metric IN (
    'COPAY','COINSURANCE','DEDUCTIBLE','OUT_OF_POCKET','VISIT_LIMIT'
  )),
  network text NOT NULL CHECK (network IN ('IN_NETWORK','OUT_OF_NETWORK','UNKNOWN')),
  coverage_level text NOT NULL CHECK (coverage_level IN ('INDIVIDUAL','FAMILY','UNKNOWN')),
  period text NOT NULL CHECK (period IN ('PER_VISIT','CALENDAR_YEAR','PLAN_YEAR','LIFETIME','UNKNOWN')),
  total integer,
  remaining integer,
  PRIMARY KEY (organization_id,verification_id,metric,network,coverage_level,period),
  FOREIGN KEY (organization_id,verification_id)
    REFERENCES app.verification_coverage_evidence(organization_id,verification_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,verification_id,verification_kind)
    REFERENCES app.verifications(organization_id,id,kind) ON DELETE RESTRICT,
  CHECK (total IS NOT NULL OR remaining IS NOT NULL),
  CHECK (total IS NULL OR total >= 0),
  CHECK (remaining IS NULL OR remaining >= 0),
  CHECK (total IS NULL OR remaining IS NULL OR remaining <= total),
  CHECK (
    (metric = 'COINSURANCE' AND total IS NOT NULL AND total <= 10000 AND remaining IS NULL)
    OR (metric = 'COPAY' AND total IS NOT NULL AND total <= 100000000 AND remaining IS NULL)
    OR (metric IN ('DEDUCTIBLE','OUT_OF_POCKET')
      AND (total IS NULL OR total <= 100000000)
      AND (remaining IS NULL OR remaining <= 100000000))
    OR (metric = 'VISIT_LIMIT'
      AND (total IS NULL OR total <= 100000)
      AND (remaining IS NULL OR remaining <= 100000))
  )
);
ALTER TABLE app.verification_benefit_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.verification_benefit_items FORCE ROW LEVEL SECURITY;
CREATE POLICY verification_benefit_owner_insert
  ON app.verification_benefit_items FOR INSERT TO CURRENT_USER
  WITH CHECK (true);

-- No runtime grants yet. A dedicated fenced completion command will write
-- coverage and benefit items atomically; coverage-only completion remains
-- restricted to COVERAGE jobs. Read exposure is a separate scoped contract.
