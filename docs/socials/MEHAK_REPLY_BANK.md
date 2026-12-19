# Mehak contextual replies

The existing social workflow engine provides two importable draft-only templates, for incoming DMs and comments. Import into Workflows, select Mehak's Instagram/Facebook connections only, run a simulation, then enable draft creation if approved. Do not enable automatic sending or substitute a generic template. Existing workflows are unchanged.

The bundled seed is the generated offline V4 reply text only, plus selected chat-evaluated examples; no inbox history, account identifiers, or private messages. The source bank currently has 514 distinct texts after replacing heart reaction variations. Only high-confidence mapped intents are selected at runtime. Unknown, negative, personal and sensitive messages do not produce drafts. Artist profile links are not verified individual release links.

## Proposed grouping for importing the 5,000 chat draft candidates

The chat batches are not present in the checkout as a machine-readable artifact. The following mapping preserves each original category (20 reply positions per category). It is a proposal for the future import, not evidence of an imported or deduplicated 5,000-entry bank.

| Group | Intent                              | Original category IDs                                                         |
| ----- | ----------------------------------- | ----------------------------------------------------------------------------- |
| G01   | General compliments                 | 1,151,153,154,155,156                                                         |
| G02   | Voice and vocal performance         | 2,3,4,64,179,180,183,184,185                                                  |
| G03   | Song and melody appreciation        | 5,176                                                                         |
| G04   | Lyrics and storytelling             | 6,146,147,182                                                                 |
| G05   | Hooks and song structure            | 7,65,69,70,71,72,177,187,188                                                  |
| G06   | Beats and energy                    | 8,9,58,59,178                                                                 |
| G07   | Favourite and repeat listening      | 10,11,75,189,198,222,223                                                      |
| G08   | Emotional connection                | 12,135,136,137,138,139,148,149,165,195,196                                    |
| G09   | Empowerment and inspiration         | 13,34,111,112,129,130,131,132,133,134                                         |
| G10   | Listening situations                | 14,51,52,53,54,55,56,57,99,191,192,193,197,238,239,240,241,242,243            |
| G11   | Video and visual appreciation       | 15,16,48,98,116,117,118,119,120,121,123,244                                   |
| G12   | Fashion and styling                 | 17,19,102,103,104,105,106,107,108,115                                         |
| G13   | Appearance and beauty               | 18,101,109,110,161                                                            |
| G14   | Nordic identity and tattoos         | 20,113,114,205                                                                |
| G15   | Follower engagement                 | 21,22,212,213,214,215,216                                                     |
| G16   | Content sharing and engagement      | 23,97,199,217,218,219,220                                                     |
| G17   | Positive wishes and celebrations    | 24,36,37,38,39,40,144,145,163,230,231,234,235,236,237                         |
| G18   | Loyal support and encouragement     | 25,35,158,159,160,162,170,171                                                 |
| G19   | Greetings and everyday conversation | 26,27,28,29,30,31,228,229,232,233                                             |
| G20   | Gratitude and acknowledgments       | 32,33,226,227                                                                 |
| G21   | Emoji and spontaneous reactions     | 41,42,43,44,45,46,47,152,166,167                                              |
| G22   | Creativity and originality          | 49,124,157,164                                                                |
| G23   | International audience              | 50,211                                                                        |
| G24   | Instruments and arrangements        | 60,61,62,63,186                                                               |
| G25   | Genre and cultural appreciation     | 66,67,68,74,142,143,181,194                                                   |
| G26   | Audio and production quality        | 73                                                                            |
| G27   | Music discovery and streaming       | 76,77,78,79,80,81,83,84,85,86,87,88,89,90,125,150,175,200,225,246,247,248,249 |
| G28   | Information requiring verification  | 82,122,245,250                                                                |
| G29   | Future music requests               | 91,92,93,94                                                                   |
| G30   | Music discovery experiences         | 95,96,100,190,224                                                             |
| G31   | Family and meaningful relationships | 126,127,128,140,141,221                                                       |
| G32   | Agreement and relatability          | 168,169                                                                       |
| G33   | Multi-intent messages               | 172,173,174,201,202,203,204,206,207,208,209,210                               |

Each chat category n maps to reply numbers (n-1)*20+1 through n*20. A subsequent import must preserve precise sub-intents, deduplicate and filter out unverifiable or sensitive claims. Heart-only messages always use exactly one red heart. Do not force a reply quota. 30–60-second scheduling and live sending are not part of this draft-only candidate.
