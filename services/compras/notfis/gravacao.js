const b = require('../../financeiro/baixa/banco');
const colunas = require('../../vendas/nota_saida_nucleo/colunas');
const consulta = require('./consulta');
const layout = require('./layout');
const regras = require('./regras');

/*
 * Geração do NOTFIS (uFrmGeracaoArquivoNotfis.pas, btnGerarArqClick), numa transação: monta o arquivo, grava o
 * histórico em cad_notfis (novo ou o mesmo registro, quando gera de novo um arquivo do histórico) e, no arquivo novo,
 * guarda o sequencial em parametros.NOTFIS_SEQUENCIAL. O arquivo volta para a tela baixar (o desktop gravava numa pasta
 * da máquina) e também fica guardado no histórico, para baixar de novo igual.
 *
 * Diferente do desktop:
 *  - o sequencial do sistema só avança (GREATEST): gerar um arquivo com sequencial menor não o faz voltar;
 *  - sem a tabela cad_notfis (script_cad_notfis.sql não aplicado), o arquivo é gerado e o sequencial guardado, mas não
 *    há histórico (o desktop dava erro ao abrir a consulta).
 */

const { ErroNotfis, n } = regras;
const LOCAL_WEB = 'MaestriaTech (download)';

/** Colunas do cad_notfis do desktop + as da web (QTDE_NOTAS, VALOR_TOTAL e ARQUIVO entram só se a tabela tiver). */
function colunasRegistro(m, conteudo, usuarioId, hoje) {
	return {
		SEQUENCIA: m.dados.sequencia,
		FILIAL: m.dados.empresa,
		TRANSPORTADORA_ID: m.dados.transportadora,
		EXPEDICAO_ID: m.dados.expedicao,
		USUARIO_ID: usuarioId,
		DATA_INICIAL: m.dados.data_inicial,
		DATA_FINAL: m.dados.data_final,
		DATA_CADASTRO: hoje,
		LOCAL_ARQUIVO: LOCAL_WEB,
		NOME_ARQUIVO: m.nome,
		VERSAO: `ve${m.dados.versao}`,
		QTDE_NOTAS: m.notas.length,
		VALOR_TOTAL: regras.resumo(m.notas).total_nf,
		ARQUIVO: conteudo,
	};
}

/**
 * POST /notfis/gerar. Devolve { id, nome, conteudo (base64), historico_gravado, novo, resumo, notas, transportadora,
 * periodo, versao, sequencia, antes (registro anterior, quando gerou de novo) }.
 */
async function gerar(req, corpo) {
	return b.emTransacao(null, async (t) => {
		const dados = regras.dadosDoCorpo(corpo);
		const antes = dados.id ? await consulta.registro(req, dados.id, t) : null;
		const m = await consulta.montar(req, corpo, t);
		if (!m.notas.length) {
			throw new ErroNotfis(422, m.dados.expedicao
				? `A expedição ${m.dados.expedicao} não tem notas de saída da empresa escolhida.`
				: 'Nenhuma nota de saída da transportadora no período.');
		}
		const geradoEm = regras.agora();
		const conteudo = layout.arquivo(m.arquivo(geradoEm));
		const valores = colunasRegistro(m, conteudo, req.userId, geradoEm.data);

		let id = 0;
		const historico = await consulta.colunasHistorico(t);
		if (historico) {
			if (antes) {
				await colunas.atualizar(t, b.PRI, 'cad_notfis', valores, { ID: antes.id });
				id = antes.id;
			} else {
				id = await colunas.inserir(t, b.PRI, 'cad_notfis', valores);
			}
		}
		const p = await consulta.parametros(t);
		if (!antes && p.temSequencial) {
			await b.executar(`UPDATE ${b.PRI()}.parametros SET NOTFIS_SEQUENCIAL = GREATEST(IFNULL(NOTFIS_SEQUENCIAL, 0), :s)`, { s: m.dados.sequencia }, t);
		}
		return {
			id, novo: !antes, antes, historico_gravado: !!historico,
			nome: m.nome, conteudo: conteudo.toString('base64'), versao: m.dados.versao, sequencia: m.dados.sequencia,
			transportadora: m.transportadora, expedicao: m.expedicao,
			periodo: { data_inicial: m.dados.data_inicial, data_final: m.dados.data_final },
			empresa: n(m.dados.empresa), resumo: regras.resumo(m.notas),
		};
	});
}

/** GET /notfis/:id/arquivo: o arquivo guardado no histórico, igual ao que foi gerado. */
async function baixar(req, id) {
	const r = await consulta.registro(req, id, null, true);
	if (!r.arquivo || !r.arquivo.length) {
		throw new ErroNotfis(404, 'Este arquivo não foi guardado (gerado pelo desktop). Use "Gerar de novo" para montar o arquivo outra vez.');
	}
	return { id: r.id, nome: r.nome_arquivo || `NOTFIS_${r.id}.txt`, conteudo: Buffer.from(r.arquivo).toString('base64') };
}

/** DELETE /notfis/:id: exclui o registro do histórico (o arquivo já enviado à transportadora não muda). */
async function excluir(req, id) {
	return b.emTransacao(null, async (t) => {
		const r = await consulta.registro(req, id, t);
		await b.executar(`DELETE FROM ${b.PRI()}.cad_notfis WHERE ID = :id`, { id: r.id }, t);
		return r;
	});
}

module.exports = { gerar, baixar, excluir, colunasRegistro, LOCAL_WEB };
