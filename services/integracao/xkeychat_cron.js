const cron = require('node-cron');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * XKEYchat: rotinas agendadas. SÓ rodam com XKEYCHAT_AGENDADO=S no ambiente da API (e nunca com demo/sem-cron.js):
 * a API de desenvolvimento não dispara nada sozinha. As chamadas ao XKEYchat de verdade ainda exigem
 * XKEYCHAT_LIBERADO=S (services/integracao/xkeychat.js).
 *
 *   a cada minuto     fila de envios (xkeychat_envio): pendentes vencidos, repetições 10/20/40/80 min
 *   a cada 5 minutos  cobrança automática das empresas com a cobrança ligada no SAX Web (dentro do horário da empresa,
 *                     uma vez por dia; services/integracao/xkeychat_cobranca.js)
 *
 * Uma execução por vez: neste processo (ocupado) e na base (xkeychat_trava, para vários servidores da API).
 */

let tarefas = [];
const ocupado = { fila: false, cobranca: false };

const ligado = () => process.env.XKEYCHAT_AGENDADO === 'S' && !process.env.SAX_SEM_CRON;

async function temIntegracao() {
    const [l] = await db_principal.query(`SELECT COUNT(*) qtd FROM ${bancoEmpresa.prefixo()}_principal.integracao_helena WHERE ATIVO = 'S'`, { type: QueryTypes.SELECT }).catch(() => [{ qtd: 0 }]);
    return Number(l && l.qtd) > 0;
}

async function executar(nome, rotina) {
    if (ocupado[nome]) return;
    ocupado[nome] = true;
    try {
        await bancoEmpresa.paraCadaEmpresa(async () => {
            try {
                if (!(await temIntegracao())) return;
                await rotina();
            } catch (erro) {
                console.error(`[MaestriaTech Chat] ${nome}:`, erro.message);
            }
        });
    } finally {
        ocupado[nome] = false;
    }
}

function iniciarCron() {
    if (tarefas.length || !ligado()) return tarefas;
    tarefas = [
        cron.schedule('* * * * *', () => executar('fila', () => require('./xkeychat_fila').processar({})), { scheduled: true, timezone: 'America/Sao_Paulo' }),
        cron.schedule('*/5 * * * *', () => executar('cobranca', () => require('./xkeychat_cobranca').executarTodas({})), { scheduled: true, timezone: 'America/Sao_Paulo' }),
    ];
    console.log('[MaestriaTech Chat] rotinas agendadas ligadas (fila a cada minuto, cobrança automática a cada 5 minutos)');
    return tarefas;
}

module.exports = { iniciarCron, ligado, executar };
