import { Certificate } from "./Certificate";
import { ConfigErrors } from "./ConfigErrors";
import { Networks } from "./Networks";
import { Page } from "./Page";

export function System() {
  return (
    <Page title="Network and certificate">
      <Networks />
      <Certificate />
      <ConfigErrors />
    </Page>
  );
}
