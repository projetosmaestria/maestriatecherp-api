/*
 * Datafrete — rotina agendada: envio das notas à Datafrete a cada minuto (fila.js), em cada base
 * (bancoEmpresa.paraCadaEmpresa), só quando alguma empresa tem a integração ligada.
 *
 * SÓ roda com DATAFRETE_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js). Ligue só depois de
 * desligar o processamento das pendências da Datafrete no SAX desktop daquela base (senão as duas pontas enviam a mesma
 * nota). As chamadas fora da máquina ainda exigem DATAFRETE_LIBERADO=S (cliente_http.js).
 */

let agendada = null;
let ocupado = false;

const ligado = (env = process.env) => env.DATAFRETE_AGENDADO === 'S' && !env.SAX_SEM_CRON;

async function executar() {
    if (ocupado) return;
    ocupado = true;
    try {
        const bancoEmpresa = require('../../../utils/banco_empresa');
        await bancoEmpresa.paraCadaEmpresa(async () => {
            try {
                if (!(await require('./configuracao').ativas()).length) return;
                await require('./fila').rotina();
            } catch (erro) {
                console.error('[datafrete] fila:', erro.message);
            }
        });
    } finally {
        ocupado = false;
    }
}

function iniciarCron({ env = process.env } = {}) {
    if (agendada || !ligado(env)) return agendada;
    const cron = require('node-cron');
    agendada = cron.schedule('* * * * *', () => executar(), { scheduled: true, timezone: 'America/Sao_Paulo' });
    console.log('[datafrete] envio das notas à Datafrete agendado (a cada minuto)');
    return agendada;
}

module.exports = { iniciarCron, ligado, executar };
