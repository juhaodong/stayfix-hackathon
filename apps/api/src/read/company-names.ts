import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, type OnApplicationBootstrap } from "@nestjs/common";
import { noteCompany } from "../domain/names.js";
import { PersonSchema } from "../entities/index.js";

/** Notes the technician companies at start-up, before any line names one. */
@Injectable()
export class CompanyNames implements OnApplicationBootstrap {
  constructor(private readonly em: EntityManager) {}

  async onApplicationBootstrap() {
    const companies = await this.em.fork().find(PersonSchema, { type: "Technician" }, { fields: ["name"] });
    for (const c of companies) noteCompany(c.name);
  }
}
