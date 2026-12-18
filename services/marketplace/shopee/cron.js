/*
 * Conciliação marketplace — Shopee: busca diária dos repasses (06:30, últimos 7 dias) de todas as lojas conectadas,
 * em cada base (bancoEmpresa.paraCadaEmpresa). O período sobreposto não duplica nada (movimentos.js).
 *
 * SÓ roda com SHOPEE_AGENDADO=S e nunca com SAX_SEM_CRON (demo/sem-cron.js). As chamadas à Shopee de verdade ainda
 * exigem SHOPEE_LIBERADO=S (config.js). Uma execução por vez.
 */

const QUANDO = '30 6 * * *';
const DIAS = 7;

let agendada = null;
let ocupado = false;

const ligado = (env = process.env) => require('./config').ler(env).agendado;

async function rotina({ dias = DIAS } = {}) {
    if (ocupado) return;
    ocupado = true;
    try {
        const bancoEmpresa = require('../../../utils/banco_empresa');
        const contas = require('../mercado_livre/contas');
        const shopee = require('./index');
        await bancoEmpresa.paraCadaEmpresa(async () => {
            let lista = [];
            try {
                lista = await contas.listar({ plataformas: ['SHOPEE'] });
            } catch (erro) {
                return; // base sem as tabelas da conciliação
            }
            const fim = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
            const inicio = new Date(Date.now() - 3 * 3600 * 1000 - (dias - 1) * 24 * 3600 * 1000).toISOString().slice(0, 10);
            for (const conta of lista.filter((c) => c.situacao === 'A')) {
                try {
                    await shopee.sincronizar({ conta, inicio, fim });
                } catch (erro) {
                    console.error(`[shopee] conta ${conta.id}:`, erro.message);
                }
            }
        });
    } finally {
        ocupado = false;
    }
}

function iniciarCron({ env = process.env } = {}) {
    if (agendada || !ligado(env)) return agendada;
    const cron = require('node-cron');
    agendada = cron.schedule(QUANDO, () => rotina(), { scheduled: true, timezone: 'America/Sao_Paulo' });
    console.log('[shopee] busca diária dos repasses ligada');
    return agendada;
}

module.exports = { iniciarCron, ligado, rotina, QUANDO };
