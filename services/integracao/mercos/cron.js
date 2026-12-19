/*
 * Integração Mercos — rotina agendada: importação dos pedidos a cada 5 minutos (pedidos.js), como o serviço do desktop.
 *
 * SÓ roda com MERCOS_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js): a API de desenvolvimento
 * não chama a Mercos sozinha. Uma execução por vez, em cada base (bancoEmpresa.paraCadaEmpresa), só nas empresas com a
 * integração ativa e "Quem processa" = SAX Web (configuracao.empresasAtivas({ somenteWeb: true })).
 */

// [{ nome, quando (cron), rotina: async (empresas) => {} }]
const TAREFAS = [
    { nome: 'pedidos', quando: '*/5 * * * *', rotina: (empresas) => require('./pedidos').rotina(empresas) },
];

let agendadas = [];
const ocupado = {};

const ligado = (env = process.env) => env.MERCOS_AGENDADO === 'S' && !env.SAX_SEM_CRON;

async function executar(nome, rotina) {
    if (ocupado[nome]) return;
    ocupado[nome] = true;
    try {
        const bancoEmpresa = require('../../../utils/banco_empresa');
        const configuracao = require('./configuracao');
        await bancoEmpresa.paraCadaEmpresa(async () => {
            try {
                const empresas = await configuracao.empresasAtivas({ somenteWeb: true });
                if (!empresas.length) return;
                await rotina(empresas);
            } catch (erro) {
                console.error(`[mercos] ${nome}:`, erro.message);
            }
        });
    } finally {
        ocupado[nome] = false;
    }
}

function iniciarCron({ tarefas = TAREFAS, env = process.env } = {}) {
    if (agendadas.length || !ligado(env)) return agendadas;
    const cron = require('node-cron');
    agendadas = tarefas.map((t) => cron.schedule(t.quando, () => executar(t.nome, t.rotina), { scheduled: true, timezone: 'America/Sao_Paulo' }));
    console.log(`[mercos] rotinas agendadas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
    return agendadas;
}

module.exports = { iniciarCron, ligado, executar, TAREFAS };
