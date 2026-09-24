# Essential question images

An editor can mark a question image **Essential to answer**. For an essential image, the server sends its image ID before the answer clock starts. Each participating client fetches and decodes the image, then acknowledges readiness. The server starts the full answer window only after every non-bot player is ready. Decorative images follow the normal round flow.

The client fails a preflight after eight seconds; the server cancels the match after ten seconds if a response is missing, and cancels immediately on a failed response. A cancelled match has no ranked rating change. A reconnect during preflight receives the round slate and image request again. The shared image cache avoids a second fetch when the question renders; the existing retry, alternative text and zoom controls remain available.

Deploy server, admin and client together before marking ranked images essential. An older client will not acknowledge the new preflight and the server will cancel its match after ten seconds. Verify cached and cold images, slow/missing image responses, decode failure, reconnect, retry and zoom on two real devices before enabling essential-image ranked content. No live device validation has been performed in this workspace.
