/**
 * The styles of every HUD part, in one fixed order (SW6). Most parts load after the map (rules-chunk.ts), but their CSS
 * stays with the page: a part appears styled, and the cascade between these sheets (tablet, phone, make-room rules)
 * does not depend on which chunk arrives first. The order is the one the parts' own imports gave before the split.
 */
import "./action-ring/action-ring.css";
import "../requests/requests.css";
import "../drawer/use/use.css";
import "./pick/pick.css";
import "./blocked/blocked.css";
import "./spotlight/spotlight.css";
import "./ui/ui.css";
import "./statblock/statblock.css";
import "./scene/scene.css";
import "./revive/revive.css";
import "./pick-attack/attack.css";
import "./result/result.css";
import "./pick-area/area-pick.css";
import "./toasts/toasts.css";
import "./areas/areas.css";
import "./banners/banners.css";
import "./dock/dock.css";
import "../vision/vision.css";
import "./spotlight/light.css";
import "./token/token.css";
import "./tools/tools.css";
import "./death/death.css";
import "./fear/fear.css";
import "@/app/(gm)/campaigns/[campaignId]/dashboard.css";
import "./feed/feed.css";
import "./hand/hand.css";
import "../actions/hand/hand.css";
import "@/components/cards/card-dialog.css";
import "@/components/party/dice/dice.css";
import "./pick-card/pick-card.css";
import "./hit/hit.css";
import "./responsive/phone.css";
import "./queue/queue.css";
import "./ally-picks/ally-picks.css";
import "../drawer/drawer.css";
import "./sheet/sheet.css";
import "../drawer/prompts/prompts.css";
