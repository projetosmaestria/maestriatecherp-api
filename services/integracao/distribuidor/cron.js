/*
 * API Distribuidor — rotinas agendadas: leitura dos pedidos a cada 5 minutos (pedidos.js) e, a cada minuto, a fila
 * DISTRIBUIDOR (fila.js: envio dos produtos, só nas empresas que ligaram o envio).
 *
 * SÓ rodam com DISTRIBUIDOR_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js): a API de
 * desenvolvimento não dispara nada sozinha. As chamadas fora da máquina ainda exigem DISTRIBUIDOR_LIBERADO=S
 * (cliente_http.js).
 *
 * Cada tarefa tem uma execução por vez, em cada base (bancoEmpresa.paraCadaEmpresa), só nas empresas com a integração
 * ativa e PROCESSADO_POR = 'WEB' (configuracao.empresasDaWeb()).
 */

const TAREFAS = [
    { nome: 'pedidos', quando: '*/5 * * * *', rotina: (empresas) => require('./pedidos').rotina(empresas) },
    { nome: 'fila', quando: '* * * * *', rotina: (empresas) => require('./fila').rotina(empresas) },
];

let agendadas = [];
const ocupado = {};

const ligado = (env = process.env) => env.DISTRIBUIDOR_AGENDADO === 'S' && !env.SAX_SEM_CRON;

async function executar(nome, rotina) {
    if (ocupado[nome]) return;
    ocupado[nome] = true;
    try {
        const configuracao = require('./configuracao');
        await require('../../../utils/banco_empresa').paraCadaEmpresa(async () => {
            try {
                const empresas = await configuracao.empresasDaWeb();
                if (empresas.length) await rotina(empresas);
            } catch (erro) {
                // Base sem o script da integração: ela não existe nesta empresa
                if (!/Unknown column|doesn't exist/i.test(String(erro.message))) console.error(`[distribuidor] ${nome}:`, erro.message);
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
    console.log(`[distribuidor] rotinas agendadas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
    return agendadas;
}

module.exports = { iniciarCron, ligado, executar, TAREFAS };
