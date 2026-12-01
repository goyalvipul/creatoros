# Kemokem compliance notes

Written 5 November 2026 from the code in this repository. These are engineering notes, not a legal opinion.

Production site: `https://os.goyalfamily.ca`. Future domain `kemokem.com` is not in use. No DNS, certificate, OAuth callback, or mailbox on that domain was changed.

| Document                                                       | What it records                                 |
| -------------------------------------------------------------- | ----------------------------------------------- |
| [data-flow-inventory.md](data-flow-inventory.md)               | What is stored, where, and what disconnect does |
| [platform-permissions.md](platform-permissions.md)             | Scopes the code requests                        |
| [deletion-and-retention.md](deletion-and-retention.md)         | What deletion actually does                     |
| [domain-migration.md](domain-migration.md)                     | Later move to kemokem.com. Not started          |
| [security-audit.md](security-audit.md)                         | Checks made this pass, and what was left        |
| [review-readiness.md](review-readiness.md)                     | Platform review table and a recording checklist |
| [unresolved-legal-questions.md](unresolved-legal-questions.md) | Facts still missing                             |

Public pages, no sign-in: `/terms`, `/privacy`, `/legal/data-deletion`. Operator on those pages: Vipul Goyal, as an individual, in British Columbia, Canada. No mailing address is printed. The contact address `privacy@kemokem.com` is the one the operator named. He confirmed on 5 November 2026 that it receives mail. No mailing address is stored in this repository.
