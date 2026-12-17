import { Certificate } from "./Certificate";
import { ConfigErrors } from "./ConfigErrors";
import { MqttSettings } from "./MqttSettings";
import { Networks } from "./Networks";
import { Page } from "./Page";

export function System() {
  return (
    <Page title="Network and certificate">
      <Networks />
      <Certificate />
      <MqttSettings />
      <ConfigErrors />
    </Page>
  );
}
