# A field guide to the web
Single-page productivity app. Success means getting from a URL to a verified passage. Scores are design judgments out of five, not measured conversion.

|Concept|Appeal|Fit|Originality|UX|Readability|Motion|Conversion|Access|Speed|Upkeep|Total|
|---|---|---|---|---|---|---|---|---|---|---|---|
|Field guide, landscape and reading desk|5|5|5|5|5|4|5|5|4|4|47|
|Graph explorer, animated network|4|4|3|3|3|5|3|3|2|2|32|
|Library catalogue, ruled index|4|4|3|4|5|2|4|5|5|5|41|

The field guide wins for a memorable entrance and clear reading order. A river leads the eye through an engraved valley. The setting sun echoes the red ink of the main action. A serif headline and italic emphasis suggest a book, with DM Sans for controls and long answers. On success, give that space back to the conversation. Keep source evidence with its answer. Use a brief stagger, subtle paper lift and tactile pressed states. Never delay typing. Keep the dark reading option.

Research led to three practical choices. Put one clear input in focus, pair an expressive illustration with quiet typography, and reveal supporting excerpts on demand. Retain native scrolling and a stable example URL.

## Phase 7 · Illustration instead of WebGL
The product is a URL form followed by text retrieval. Neither part benefits from spatial manipulation. A scene would compete with reading and require extra JavaScript, GPU time, a fallback and lifecycle management. The original print serves as the only signature visual. It uses responsive WebP files in public/valley-{840,1500,2172}.webp, intrinsic dimensions and empty alt text. Losing the print leaves every task available. The composition stays static under reduced motion and leaves the DOM entirely once conversation starts.

CSS handles state feedback and one staggered entrance. Native cross-document view transitions are progressive enhancement. There is only one product route. No scroll controller, JS animation engine or 3D package was adopted.
