const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Conciliadora, fase 5: atualiza o aviso "N pagamentos prontos para conciliar" do menu às 07:00, 12:00 e 17:00
 * (horário de Brasília) e um minuto depois de a API subir (não com demo/sem-cron.js). Só consulta a Conciliadora;
 * não concilia nem envia vendas.
 */

let tarefa = null;

async function executar(origem) {
    const conciliacaoCartao = require('../../../controllers/financeiro/conciliacao_cartao');
    try {
        // Várias empresas na mesma API: uma de cada vez, cada uma no seu banco (ROTINAS_EMPRESAS)
        const qtds = await bancoEmpresa.paraCadaEmpresa(() => conciliacaoCartao.atualizarAvisos());
        const qtd = qtds.reduce((soma, n) => soma + n, 0);
        console.log(`[Conciliadora Aviso] ${origem}: ${qtd} empresa(s) consultada(s).`);
    } catch (erro) {
        console.error('[Conciliadora Aviso] Erro:', erro.message || erro);
    }
}

function iniciarCron() {
    if (tarefa) return tarefa;
    tarefa = cron.schedule('0 7,12,17 * * *', () => executar('rotina agendada'), { scheduled: true, timezone: 'America/Sao_Paulo' });
    if (!process.env.SAX_SEM_CRON) setTimeout(() => executar('início da API'), 60 * 1000).unref();
    console.log('[Conciliadora Aviso] Rotina registrada às 07:00, 12:00 e 17:00 (Horário de Brasília).');
    return tarefa;
}

module.exports = { iniciarCron };
