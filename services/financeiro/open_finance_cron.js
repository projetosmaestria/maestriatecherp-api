const cron = require('node-cron');
const openFinanceService = require('./open_finance_service');

const bancoEmpresa = require('../../utils/banco_empresa');

let cronJob = null;

/*
 * Rotinas do Open Finance em TODAS as empresas com conta movimento ativa no Open Finance (lista mantida por
 * open_finance_empresas.js), além das de ROTINAS_EMPRESAS. Cada empresa roda no banco dela, uma de cada vez.
 */
const emCadaEmpresa = (rotina) => bancoEmpresa.paraCadaEmpresa(rotina, { cnpjsExtras: openFinanceService.listarEmpresas() });

async function sincronizar(empresa) {
    try {
        const resultado = await openFinanceService.sincronizarExtratosOpenFinance();
        console.log(`[Open Finance Cron] Sincronização programada concluída${empresa}:`, JSON.stringify(resultado));
    } catch (error) {
        console.error(`[Open Finance Cron] Erro durante a execução programada${empresa}:`, error);
    }
}

async function gerarProtocolosIniciais(empresa) {
    try {
        const resultado = await openFinanceService.gerarProtocolosContasVinculadas();
        if (resultado && Array.isArray(resultado.contas) && resultado.contas.length > 0) {
            console.log(`[Open Finance Cron] Geração automática de protocolos para contas já vinculadas${empresa}:`, JSON.stringify(resultado));
        }
    } catch (error) {
        console.error(`[Open Finance Cron] Erro ao gerar protocolos iniciais${empresa}:`, error);
    }
}

/**
 * Inicializa as rotinas (horário de Brasília):
 *   - ao subir a API e a cada 30 minutos: confere a liberação do Open Finance pelo banco (ex.: PENDENTE_VALIDACAO), avisa
 *     no sino só quando a situação muda e gera o protocolo assim que liberar (contas já liberadas usam o protocolo guardado
 *     por 6 horas, sem nova chamada à TecnoSpeed);
 *   - às 04:00, 10:00 e 14:00: sincroniza os extratos.
 */
function iniciarCron() {
    if (cronJob) {
        console.log('[Open Finance Cron] Cron já inicializada anteriormente.');
        return cronJob;
    }

    const prefixo = (empresa) => (empresa ? ` (${empresa.prefixo})` : '');

    // Garante automaticamente o protocolo das contas já vinculadas ao iniciar o serviço. Não roda com SAX_SEM_CRON
    // (ambientes de teste com demo/sem-cron.js): chamaria a TecnoSpeed real com as contas da base apontada.
    if (process.env.SAX_SEM_CRON) {
        console.log('[Open Finance Cron] SAX_SEM_CRON ligado: sem a geração inicial de protocolos.');
    } else {
        setImmediate(() => {
            emCadaEmpresa((empresa) => gerarProtocolosIniciais(prefixo(empresa)))
                .catch((e) => console.error('[Open Finance Cron] Falha na verificação inicial de protocolos:', e));
        });
    }

    console.log('[Open Finance Cron] Registrando rotina cron às 04:00, 10:00 e 14:00 (Horário de Brasília)...');

    cronJob = cron.schedule(
        '0 4,10,14 * * *',
        async () => {
            const dataHoraBrasilia = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
            console.log(`[Open Finance Cron] Executando sincronização programada de extratos em: ${dataHoraBrasilia}`);
            await emCadaEmpresa((empresa) => sincronizar(prefixo(empresa)));
        },
        { scheduled: true, timezone: 'America/Sao_Paulo' }
    );

    cron.schedule(
        '*/30 * * * *',
        async () => {
            await emCadaEmpresa((empresa) => gerarProtocolosIniciais(prefixo(empresa)));
        },
        { scheduled: true, timezone: 'America/Sao_Paulo' }
    );

    console.log('[Open Finance Cron] Rotina cron ativada com sucesso.');
    return cronJob;
}

module.exports = {
    iniciarCron
};
