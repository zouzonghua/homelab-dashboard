-- A small dashboard is one versioned document. CAS writes avoid lost updates
-- across Worker isolates; an audit entry is committed in the same D1 batch.
CREATE TABLE dashboard_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0,
  mutation_id TEXT NOT NULL DEFAULT '',
  document TEXT NOT NULL CHECK (json_valid(document))
);
INSERT INTO dashboard_state (id, document) VALUES (1,
  '{"nextId":1,"settings":{"date":"","title":"Homelab","columns":4},"categories":[],"services":[]}');
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mutation_id TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL DEFAULT '',
  entry TEXT NOT NULL CHECK (json_valid(entry))
);
CREATE INDEX audit_action ON audit_logs(action, id DESC);
CREATE INDEX audit_resource ON audit_logs(resource_type, resource_id, id DESC);
