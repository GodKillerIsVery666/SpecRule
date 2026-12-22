class AuditLog:
    def __init__(self):
        self.events: list[dict] = []

    def record(self, action: str, tenant_id: str, now: int, **meta) -> dict:
        entry = {
            "action": action,
            "tenant_id": tenant_id,
            "now": now,
            **meta,
        }
        self.events.append(entry)
        return entry
