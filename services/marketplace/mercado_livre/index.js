const config = require('./config');
const cripto = require('./cripto');
const estado = require('./estado');
const oauth = require('./oauth');
const http = require('./http');
const tipos = require('./tipos');
const leitor = require('./leitor_liberacoes');
const relatorio = require('./relatorio_liberacoes');
const faturamento = require('./faturamento');
const movimentos = require('./movimentos');
const casamento = require('./casamento');
const contas = require('./contas');
const conciliacao = require('./conciliacao');

/*
 * Conciliação marketplace — Mercado Livre / Mercado Pago (etapa 1: base, sem tela e sem baixa).
 * Documentação: docs/conciliacao_marketplace/ (00_decisoes, 01_desktop_banco, 02_api_mercado_pago_livre, 03_etapa1_base).
 *
 *   importarArquivo({ conta, buffer, nome, usuarioId })            arquivo do relatório de liberações enviado pelo usuário
 *   importarRelatorio({ conta, arquivo, usuarioId })                 relatório já gerado no Mercado Pago (nome do /list)
 *   importarFaturamento({ conta, chave, grupo, usuarioId })          detalhes do faturamento de um período
 * conta: { id, empresa_id } (contas.obter). Tudo idempotente (movimentos.js).
 */

async function emTransacao(fn) {
    const db = require('../../../databases/sq_principal');
    const t = await db.transaction();
    try {
        const r = await fn(t);
        await t.commit();
        return r;
    } catch (erro) {
        await t.rollback().catch(() => null);
        throw erro;
    }
}

async function gravarLeitura(conta, lido, { nome, conteudo, origem, usuarioId }) {
    return emTransacao((t) => movimentos.gravar({
        contaId: conta.id, empresaId: conta.empresa_id, fonte: 'LIBERACAO', origem, usuarioId, movimentos: lido.movimentos,
        arquivo: {
            nome, conteudo, inicio: lido.periodo.inicio, fim: lido.periodo.fim,
            saldoInicial: lido.conferencia.saldoInicial, saldoFinal: lido.conferencia.saldoFinal, avisos: lido.avisos,
        },
    }, t)).then((r) => ({ ...r, conferencia: lido.conferencia, avisos: lido.avisos, periodo: lido.periodo }));
}

async function importarArquivo({ conta, buffer, nome = '', usuarioId = 0 }) {
    const lido = leitor.lerArquivo(buffer, nome);
    return gravarLeitura(conta, lido, { nome, conteudo: buffer, origem: 'ARQUIVO', usuarioId });
}

async function importarRelatorio({ conta, arquivo, usuarioId = 0 }) {
    const acesso = await contas.acessoValido(conta.id);
    const buffer = await relatorio.baixar(acesso, arquivo);
    const lido = relatorio.ler(buffer, arquivo);
    return gravarLeitura(conta, lido, { nome: arquivo, conteudo: buffer, origem: 'API', usuarioId });
}

async function importarFaturamento({ conta, chave, grupo = 'ML', usuarioId = 0 }) {
    const acesso = await contas.acessoValido(conta.id);
    const lista = await faturamento.detalhes(acesso, { chave, grupo });
    const linhas = faturamento.paraMovimentos(lista, { grupo, chave });
    return emTransacao((t) => movimentos.gravar({
        contaId: conta.id, empresaId: conta.empresa_id, fonte: 'FATURAMENTO', origem: 'API', usuarioId, movimentos: linhas,
        arquivo: { nome: `faturamento-${grupo}-${chave}`, conteudo: JSON.stringify(lista), periodo: chave },
    }, t));
}

module.exports = {
    config, cripto, estado, oauth, http, tipos, leitor, relatorio, faturamento, movimentos, casamento, contas, conciliacao,
    importarArquivo, importarRelatorio, importarFaturamento,
};
