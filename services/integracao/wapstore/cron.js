/*
 * Wapstore — rotinas agendadas: importação de pedidos a cada 5 minutos e situação final a cada 2 horas (pedidos.js), fila
 * WAPSTORE a cada minuto (fila.js: cadastro, fotos, estoque, preço, nota, rastreio e reversa) e conferência noturna às
 * 02:40 (fila.js rotinaNoturna: põe na fila o estoque e o preço dos produtos, só nas empresas que a ligaram).
 *
 * SÓ rodam com WAPSTORE_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js): a API de
 * desenvolvimento não dispara nada sozinha. As chamadas à loja fora da máquina ainda exigem WAPSTORE_LIBERADO=S
 * (services/integracao/wapstore/cliente_http.js).
 *
 * Cada tarefa tem uma execução por vez, em cada base (bancoEmpresa.paraCadaEmpresa), só nas empresas com
 * a integração ativa e PROCESSADO_POR = 'WEB' (configuracao.empresasDaWeb()).
 */

// [{ nome, quando (cron), rotina: async (empresas) => {} }]
const TAREFAS = [
    { nome: 'pedidos', quando: '*/5 * * * *', rotina: (empresas) => require('./pedidos').rotina(empresas) },
    { nome: 'situacao final', quando: '20 */2 * * *', rotina: (empresas) => require('./pedidos').rotinaFinal(empresas) },
    { nome: 'fila', quando: '* * * * *', rotina: (empresas) => require('./fila').rotina(empresas) },
    { nome: 'conferencia', quando: '40 2 * * *', rotina: (empresas) => require('./fila').rotinaNoturna(empresas) },
];

let agendadas = [];
const ocupado = {};

const ligado = (env = process.env) => env.WAPSTORE_AGENDADO === 'S' && !env.SAX_SEM_CRON;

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
                console.error(`[wapstore] ${nome}:`, erro.message);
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
    console.log(`[wapstore] rotinas agendadas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
    return agendadas;
}

module.exports = { iniciarCron, ligado, executar, TAREFAS };
