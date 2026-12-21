/*
 * Integração Mercos — rotinas agendadas, como o serviço do desktop: a cada 5 minutos a importação dos pedidos (pedidos.js)
 * e, logo depois, a fila de envio à Mercos (fila.js: varredura das notas + estoque, preço, situação, notas e títulos);
 * uma vez por dia, a varredura dos títulos vencidos (retorno.js varrerTitulos).
 *
 * SÓ roda com MERCOS_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js): a API de desenvolvimento
 * não chama a Mercos sozinha. Uma execução por vez, em cada base (bancoEmpresa.paraCadaEmpresa), só nas empresas com a
 * integração ativa e "Quem processa" = SAX Web (configuracao.empresasAtivas({ somenteWeb: true })).
 */

// [{ nome, quando (cron), rotina: async (empresas) => {} }]
const TAREFAS = [
    {
        nome: 'pedidos', quando: '*/5 * * * *',
        rotina: async (empresas) => {
            try { await require('./pedidos').rotina(empresas); } catch (erro) { console.error('[mercos] pedidos:', erro.message); }
            // Recarrega a configuração: a leitura dos pedidos acabou de gravar a data (o estoque só vai com ela em dia)
            const atuais = await require('./configuracao').empresasAtivas({ somenteWeb: true });
            await require('./fila').rotina(atuais);
        },
    },
    { nome: 'titulos', quando: '30 6 * * *', rotina: (empresas) => require('./fila').rotinaTitulos(empresas) },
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
