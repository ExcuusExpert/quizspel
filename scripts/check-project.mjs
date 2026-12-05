import assert from "node:assert/strict";
import { TOPICS } from "../shared/questions.js";
import { lightColorCommands, tuyaConfigured } from "../worker/tuya.js";

assert.equal(TOPICS.length, 12, "Er moeten precies 12 onderwerpen zijn.");
assert.equal(TOPICS.reduce((sum, topic) => sum + topic.questions.length, 0), 60, "Er moeten precies 60 vragen zijn.");

const ids = new Set();
for (const topic of TOPICS) {
  assert.ok(topic.id && topic.title && topic.icon, `Onderwerp mist metadata: ${topic.title}`);
  assert.ok(!ids.has(topic.id), `Dubbel onderwerp-id: ${topic.id}`);
  ids.add(topic.id);
  assert.equal(topic.questions.length, 5, `${topic.title} moet precies 5 vragen hebben.`);
  for (const [index, question] of topic.questions.entries()) {
    assert.ok(question.q?.trim(), `Vraag ${index + 1} van ${topic.title} is leeg.`);
    assert.ok(question.a?.trim(), `Antwoord ${index + 1} van ${topic.title} is leeg.`);
  }
}

assert.equal(tuyaConfigured({
  TUYA_ACCESS_ID: "id",
  TUYA_ACCESS_SECRET: "secret",
  TUYA_DEVICE_ID: "device"
}), true, "Tuya moet met de ingestelde ACCESS_ID/ACCESS_SECRET-secrets actief zijn.");
assert.deepEqual(lightColorCommands("red"), [
  { code: "switch_led", value: true },
  { code: "work_mode", value: "colour" },
  { code: "colour_data_v2", value: { h: 0, s: 1000, v: 1000 } }
], "De kleuractie moet het standaard datapuntformaat van de lamp gebruiken.");

console.log("Projectcontrole geslaagd: quizinhoud en Tuya-lampcommando's gecontroleerd.");
