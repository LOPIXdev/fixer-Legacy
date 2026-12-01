import { EXAMPLE } from "./intake.mjs";
import { handleMessage } from "./session.mjs";

export function runWalkthrough(store) {
  function send(input) {
    console.log(`> ${input}\n${handleMessage(store, input)}\n`);
  }

  console.log("FIXER • Kurgusal fiyatlar, yerel izleme ve yerel alarm kutusu.\nHer gösterim boş bir oturumda başlar.\n");
  send("fixture seç alarm-800");
  send("saati kur 2027-01-04 08:00");
  send("Uçak bileti fiyatını takip et.");
  send("Onaylıyorum");
  send(EXAMPLE.replace("6.000 TL", "800 TRY"));

  const approval = `takibi onaylıyorum ${store.read().draft.id}`;
  send(approval);
  send(approval);
  const { id } = store.read().tasks[0];
  send(`görev detay ${id}`);
  send(`görev dry-run ${id}`);
  send(`takibi etkinleştir ${id}`);

  for (const slot of ["04 09:00", "04 18:00", "05 09:00", "05 18:00", "06 09:00"]) {
    send(`saati ilerlet 2027-01-${slot}`);
  }
  send("alarmları kontrol et");
  send(`görev detay ${id}`);
  send(`kontrol geçmişi ${id}`);
  send("fiyat alarmları");
  send(`görev iptal ${id}`);
  send("saati ilerlet 2027-01-06 18:00");
  send(`görev detay ${id}`);
}
