const config = require('./config');

/*
 * Conciliação marketplace — busca diária dos recebimentos do Pagar.me e do Mercado Pago (06:45) das contas conectadas, em
 * cada base. Só roda com PAGARME_AGENDADO=S / MERCADO_PAGO_AGENDADO=S e nunca com SAX_SEM_CRON; as chamadas de verdade
 * ainda exigem PAGARME_LIBERADO=S / MERCADO_PAGO_LIBERADO=S. O período sobreposto não duplica nada. Vai até ontem: o dia de
 * hoje ainda pode ter recebimentos a entrar.
 */

const QUANDO = '45 6 * * *';
const DIAS = 7;
const MAX_ETAPAS = 60; // de 25 s cada

let agendada = null;
let ocupado = false;

const ligadas = (env = process.env) => Object.keys(config.PLATAFORMAS).filter((p) => config.ler(p, env).agendado);

async function buscarConta(conta, { inicio, fim }) {
    const gateways = require('./index');
    let continuar = '';
    for (let n = 0; n < MAX_ETAPAS; n++) {
        const r = await gateways.sincronizar({ conta, inicio, fim, continuar });
        if (!r.incompleto) return;
        continuar = r.continuar;
    }
    console.error(`[gateways] conta ${conta.id}: a busca não terminou no tempo previsto e continua amanhã`);
}

async function rotina({ plataformas = ligadas(), dias = DIAS, agora = Date.now() } = {}) {
    if (ocupado || !plataformas.length) return;
    ocupado = true;
    try {
        const contas = require('../mercado_livre/contas');
        const dia = (n) => new Date(agora - 3 * 3600 * 1000 - n * 24 * 3600 * 1000).toISOString().slice(0, 10);
        await require('../../../utils/banco_empresa').paraCadaEmpresa(async () => {
            let lista = [];
            try {
                lista = await contas.listar({ plataformas });
            } catch (erro) {
                return; // base sem as tabelas da conciliação
            }
            for (const conta of lista.filter((c) => c.situacao === 'A' && c.manual !== 'S')) {
                try {
                    await buscarConta(conta, { inicio: dia(dias), fim: dia(1) });
                } catch (erro) {
                    console.error(`[gateways] conta ${conta.id}:`, erro.message);
                }
            }
        });
    } finally {
        ocupado = false;
    }
}

function iniciarCron({ env = process.env } = {}) {
    if (agendada || !ligadas(env).length) return agendada;
    agendada = require('node-cron').schedule(QUANDO, () => rotina(), { scheduled: true, timezone: 'America/Sao_Paulo' });
    console.log(`[gateways] busca diária ligada: ${ligadas(env).join(', ')}`);
    return agendada;
}

module.exports = { iniciarCron, ligadas, rotina, QUANDO };
