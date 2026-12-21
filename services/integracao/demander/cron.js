/*
 * Demander — rotina agendada: leitura e importação dos pedidos a cada 5 minutos (pedidos.js). Uma leitura gasta as 2
 * chamadas que a Demander permite a cada 5 minutos; sem espaço (ex.: alguém usou "Sincronizar agora"), a empresa fica
 * para a rodada seguinte (cliente_http.js).
 *
 * SÓ roda com DEMANDER_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js): a API de
 * desenvolvimento não dispara nada sozinha. As chamadas à Demander fora da máquina ainda exigem DEMANDER_LIBERADO=S.
 *
 * Uma execução por vez, em cada base (bancoEmpresa.paraCadaEmpresa), só nas empresas com a integração ativa e
 * PROCESSADO_POR = 'WEB' (configuracao.empresasDaWeb()).
 */

const TAREFAS = [
    { nome: 'pedidos', quando: '*/5 * * * *', rotina: (empresas) => require('./pedidos').rotina(empresas) },
];

let agendadas = [];
const ocupado = {};

const ligado = (env = process.env) => env.DEMANDER_AGENDADO === 'S' && !env.SAX_SEM_CRON;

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
                console.error(`[demander] ${nome}:`, erro.message);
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
    console.log(`[demander] rotinas agendadas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
    return agendadas;
}

module.exports = { iniciarCron, ligado, executar, TAREFAS };
