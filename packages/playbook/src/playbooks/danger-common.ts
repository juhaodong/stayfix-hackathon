import type { DangerLang } from "../types.js";

/**
 * The lines both danger playbooks say the same way, by hand in each language: the second
 * message (what happens next, who answers), the line when nobody could be told, and the line before
 * the safety message said again.
 * No native speaker has read the French, Spanish or Italian yet.
 */
export const dangerCommon: Record<DangerLang, { next: string; person: string; noPerson: string; unreachable: string; repeat: string; emergencyLine: string }> = {
  en: {
    next: "I've asked the team to send someone. I'll tell you here as soon as someone is on the way.",
    person: "A team member will answer you here.",
    noPerson: "The team has been told, and someone will answer you here.",
    unreachable: "If nobody answers you here in the next few minutes, please call the emergency number above.",
    repeat: "Until someone has checked it, please keep to this:",
    emergencyLine: "Emergency: {number}",
  },
  de: {
    next: "Ich habe das Team gebeten, jemanden zu schicken. Ich sage Ihnen hier Bescheid, sobald jemand unterwegs ist.",
    person: "Jemand aus unserem Team antwortet Ihnen hier.",
    noPerson: "Das Team ist informiert, und jemand antwortet Ihnen hier.",
    unreachable: "Wenn Ihnen hier in den nächsten Minuten niemand antwortet, rufen Sie bitte die Notrufnummer oben an.",
    repeat: "Bis jemand nachgesehen hat, halten Sie sich bitte daran:",
    emergencyLine: "Notruf: {number}",
  },
  fr: {
    next: "J'ai demandé à l'équipe d'envoyer quelqu'un. Je vous préviens ici dès que quelqu'un est en route.",
    person: "Quelqu'un de notre équipe vous répondra ici.",
    noPerson: "L'équipe est prévenue, et quelqu'un vous répondra ici.",
    unreachable: "Si personne ne vous répond ici dans les prochaines minutes, appelez le numéro d'urgence ci-dessus.",
    repeat: "Tant que personne n'a vérifié, veuillez continuer à suivre ceci :",
    emergencyLine: "Urgences : {number}",
  },
  es: {
    next: "He pedido al equipo que envíe a alguien. Le avisaré aquí en cuanto alguien esté en camino.",
    person: "Alguien de nuestro equipo le responderá aquí.",
    noPerson: "El equipo está avisado y alguien le responderá aquí.",
    unreachable: "Si nadie le responde aquí en los próximos minutos, llame al número de emergencias de arriba.",
    repeat: "Hasta que alguien lo haya revisado, siga esto, por favor:",
    emergencyLine: "Emergencias: {number}",
  },
  it: {
    next: "Ho chiesto al team di mandare qualcuno. Le scrivo qui appena qualcuno è in arrivo.",
    person: "Qualcuno del nostro team le risponderà qui.",
    noPerson: "Il team è stato avvisato e qualcuno le risponderà qui.",
    unreachable: "Se nessuno le risponde qui nei prossimi minuti, chiami il numero di emergenza indicato sopra.",
    repeat: "Finché qualcuno non ha controllato, segua queste indicazioni:",
    emergencyLine: "Emergenze: {number}",
  },
};
