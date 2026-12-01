/*
 * Xkey Marketplace — rotinas agendadas (etapas 3 e 4): a cada 3 minutos, uma rodada por empresa (fila.js rodada):
 * importação dos pedidos ANTES do envio do estoque (decisão aprovada: o estoque já sai com os pedidos novos), varredura do
 * retorno (confirmação, nota autorizada com a etiqueta, rastreio, entrega) e a fila (estoque, preço e o retorno).
 *
 * SÓ rodam com PLUG4MARKET_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js): a API de
 * desenvolvimento não dispara nada sozinha. As chamadas para fora da máquina ainda exigem PLUG4MARKET_LIBERADO=S
 * (services/integracao/plug4market/cliente_http.js).
 *
 * Cada tarefa terá uma execução por vez, em cada base (bancoEmpresa.paraCadaEmpresa), só nas empresas com a integração
 * ativa, PROCESSADO_POR = 'WEB' (configuracao.empresasDaWeb()) e a "integração automática" ligada.
 */

// [{ nome, quando (cron), rotina: async (empresas) => {} }]
const TAREFAS = [
    { nome: 'rodada', quando: '*/3 * * * *', rotina: (empresas) => require('./fila').rotina(empresas) },
];

let agendadas = [];
const ocupado = {};

const ligado = (env = process.env) => env.PLUG4MARKET_AGENDADO === 'S' && !env.SAX_SEM_CRON;

async function executar(nome, rotina) {
    if (ocupado[nome]) return;
    ocupado[nome] = true;
    try {
        const bancoEmpresa = require('../../../utils/banco_empresa');
        const configuracao = require('./configuracao');
        await bancoEmpresa.paraCadaEmpresa(async () => {
            try {
                const empresas = (await configuracao.empresasDaWeb()).filter((c) => c.flags.integracao_automatica);
                if (!empresas.length) return;
                await rotina(empresas);
            } catch (erro) {
                console.error(`[plug4market] ${nome}:`, erro.message);
            }
        });
    } finally {
        ocupado[nome] = false;
    }
}

function iniciarCron({ tarefas = TAREFAS, env = process.env } = {}) {
    if (agendadas.length || !ligado(env)) return agendadas;
    if (!tarefas.length) {
        console.log('[plug4market] rotinas agendadas ligadas (nenhuma tarefa nesta versão)');
        return agendadas;
    }
    const cron = require('node-cron');
    agendadas = tarefas.map((t) => cron.schedule(t.quando, () => executar(t.nome, t.rotina), { scheduled: true, timezone: 'America/Sao_Paulo' }));
    console.log(`[plug4market] rotinas agendadas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
    return agendadas;
}

module.exports = { iniciarCron, ligado, executar, TAREFAS };
