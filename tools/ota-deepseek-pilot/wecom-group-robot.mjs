// In the repository use the shared sender. pilot.cmd stages its standalone
// implementation under this basename, so the server needs no repository tree.
export {
  fingerprintWeComWebhook,
  sendWeComGroupRobotMessage,
} from '../uat/wecom/src/wecom-group-robot.mjs'
