/*
 * Magento 2 — rotinas agendadas. Etapa 2: importação de pedidos a cada 5 minutos (services/integracao/magento2/pedidos.js).
 *
 * SÓ rodam com MAGENTO2_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js): a API de
 * desenvolvimento não dispara nada sozinha. As chamadas a uma loja fora da máquina ainda exigem MAGENTO2_LIBERADO=S
 * (services/integracao/magento2/cliente_http.js).
 *
 * Próximas etapas (levantamento, decisão 4): pedidos a cada 5 min, fila MAGENTO2 a cada 1 min e conferência noturna
 * de estoque/preço, cada uma com uma execução por vez, em cada base (bancoEmpresa.paraCadaEmpresa), só nas empresas com
 * a integração ativa e PROCESSADO_POR = 'WEB' (configuracao.empresasDaWeb()).
 */

// [{ nome, quando (cron), rotina: async (empresas) => {} }]; fila MAGENTO2 e estoque/preço entram nas próximas etapas
const TAREFAS = [
    { nome: 'pedidos', quando: '*/5 * * * *', rotina: (empresas) => require('./pedidos').rotina(empresas) },
];

let agendadas = [];
const ocupado = {};

const ligado = (env = process.env) => env.MAGENTO2_AGENDADO === 'S' && !env.SAX_SEM_CRON;

async function executar(nome, rotina) {
    if (ocupado[nome]) return;
    ocupado[nome] = true;
    try {
        const bancoEmpresa = require('../../../utils/banco_empresa');
        const configuracao = require('./configuracao');
        await bancoEmpresa.paraCadaEmpresa(async () => {
            try {
                const empresas = await configuracao.empresasDaWeb();
                if (!empresas.length) return;
                await rotina(empresas);
            } catch (erro) {
                console.error(`[magento2] ${nome}:`, erro.message);
            }
        });
    } finally {
        ocupado[nome] = false;
    }
}

function iniciarCron({ tarefas = TAREFAS, env = process.env } = {}) {
    if (agendadas.length || !ligado(env)) return agendadas;
    if (!tarefas.length) {
        console.log('[magento2] rotinas agendadas ligadas (nenhuma tarefa nesta versão)');
        return agendadas;
    }
    const cron = require('node-cron');
    agendadas = tarefas.map((t) => cron.schedule(t.quando, () => executar(t.nome, t.rotina), { scheduled: true, timezone: 'America/Sao_Paulo' }));
    console.log(`[magento2] rotinas agendadas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
    return agendadas;
}

module.exports = { iniciarCron, ligado, executar, TAREFAS };
