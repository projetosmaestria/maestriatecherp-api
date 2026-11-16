const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * ProJuris: rotinas agendadas. SÓ rodam com PROJURIS_AGENDADO=S no ambiente da API (e nunca com demo/sem-cron.js):
 * a API de desenvolvimento não dispara nada sozinha. As chamadas ao ProJuris de produção ainda exigem
 * PROJURIS_LIBERADO=S (services/financeiro/projuris/cliente_http.js).
 *
 *   a cada minuto     fila de baixas/estornos da web (pendencias_integracao, API = PROJURIS)
 *   a cada 10 minutos unidades organizacionais, clientes, títulos novos e conferência (em partes), por conta do ProJuris
 *
 * Em cada empresa (banco do cliente) só faz algo se houver integração ligada (integracao_projuris.INTEGRACAO_ATIVA).
 */

let tarefas = [];
const ocupado = { fila: false, sincronizacao: false };

const ligado = () => process.env.PROJURIS_AGENDADO === 'S' && !process.env.SAX_SEM_CRON;

async function executar(nome, rotina) {
    if (ocupado[nome]) return;
    ocupado[nome] = true;
    try {
        await bancoEmpresa.paraCadaEmpresa(async () => {
            try {
                const fila = require('./fila');
                if (!(await fila.empresasLigadas()).size) return;
                await rotina();
            } catch (erro) {
                console.error(`[projuris] ${nome}:`, erro.message);
            }
        });
    } finally {
        ocupado[nome] = false;
    }
}

function iniciarCron() {
    if (tarefas.length || !ligado()) return tarefas;
    tarefas = [
        cron.schedule('* * * * *', () => executar('fila', () => require('./fila').processar({})), { scheduled: true, timezone: 'America/Sao_Paulo' }),
        cron.schedule('*/10 * * * *', () => executar('sincronizacao', () => require('./sincronizacao').rodarTodas({})), { scheduled: true, timezone: 'America/Sao_Paulo' }),
    ];
    console.log('[projuris] rotinas agendadas ligadas (fila a cada minuto, sincronização a cada 10 minutos)');
    return tarefas;
}

module.exports = { iniciarCron, ligado };
