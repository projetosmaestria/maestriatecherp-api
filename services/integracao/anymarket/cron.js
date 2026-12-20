/*
 * AnyMarket — rotinas agendadas: leitura do feed de pedidos a cada 5 minutos (pedidos.js, como o desktop) e fila
 * ANYMARKET a cada minuto (fila.js: varredura do retorno — nota, XML, rastreio, cancelamento — e envio de estoque e
 * preço). Objetos de catálogo (produto, grade, marca, categorias, setor, foto) ficam na fila para a etapa 2.
 *
 * SÓ rodam com ANYMARKET_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js): a API de
 * desenvolvimento não dispara nada sozinha. As chamadas à AnyMarket fora da máquina ainda exigem ANYMARKET_LIBERADO=S
 * (services/integracao/anymarket/cliente_http.js).
 *
 * Cada tarefa tem uma execução por vez, em cada base (bancoEmpresa.paraCadaEmpresa), só nas empresas com
 * a integração ativa e PROCESSADO_POR = 'WEB' (configuracao.empresasDaWeb()).
 */

// [{ nome, quando (cron), rotina: async (empresas) => {} }]
const TAREFAS = [
    { nome: 'pedidos', quando: '*/5 * * * *', rotina: (empresas) => require('./pedidos').rotina(empresas) },
    { nome: 'fila', quando: '* * * * *', rotina: (empresas) => require('./fila').rotina(empresas) },
];

let agendadas = [];
const ocupado = {};

const ligado = (env = process.env) => env.ANYMARKET_AGENDADO === 'S' && !env.SAX_SEM_CRON;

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
                console.error(`[anymarket] ${nome}:`, erro.message);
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
    console.log(`[anymarket] rotinas agendadas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
    return agendadas;
}

module.exports = { iniciarCron, ligado, executar, TAREFAS };
