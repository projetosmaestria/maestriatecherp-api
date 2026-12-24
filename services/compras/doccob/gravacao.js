const b = require('../../financeiro/baixa/banco');
const vencimentos = require('../../../utils/vencimento');
const colunas = require('../../vendas/nota_saida_nucleo/colunas');
const tetoGastos = require('../../financeiro/teto_gastos');
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Gravação da importação DOCCOB (uFrmImportacaoArquivoDoccob.pas, btnGravarClick + GravarContasAPagar), numa transação
 * por arquivo. Cada documento de cobrança (352) do arquivo vira um título a pagar para a transportadora, com o valor do
 * documento, o vencimento escolhido (o do arquivo por padrão), o plano financeiro, o tipo de pagamento, a data de
 * lançamento e a competência da tela, e o histórico com o nome do arquivo e os conhecimentos cobrados.
 *
 * Diferente do desktop:
 *  - o desktop lançava um título só, com os dados do último documento do arquivo, mesmo quando havia vários; a web lança
 *    um título por documento;
 *  - documento com ação "E" (a transportadora excluiu a cobrança), sem valor ou repetido no arquivo não é lançado;
 *  - documento que já tem título "COB<número>" só é lançado de novo com a confirmação da tela (o desktop perguntava);
 *  - teto de gastos conferido antes de gravar, como nas outras entradas do SAX Web.
 */

const { ErroDoccob, r2 } = regras;

/** Lançamentos para o teto de gastos (os mesmos títulos que serão gravados). */
function lancamentosTeto(documentos, dados) {
	return documentos.filter((d) => d.situacao === 'importar').map((d) => ({
		plano: dados.plano, centro: dados.centro_custo, projeto: 0, atividade: 0, competencia: dados.competencia, valor: d.valor,
	}));
}

/**
 * POST /doccob/importar: grava os títulos do arquivo numa transação. Devolve
 * { importados: [...], ignorados: [...], fornecedor, resumo, erros } (erros = linhas do arquivo que não foram lidas).
 */
async function importar(req, arquivo, corpo = {}) {
	const lido = consulta.lerArquivo(arquivo);
	const dados = consulta.dadosDoCorpo(corpo);
	return b.emTransacao(null, async (t) => {
		const ctx = await consulta.contexto(req, dados, t);
		const erros = regras.conferirDados(dados, ctx);
		if (erros.length) throw new ErroDoccob(422, `Revise os dados do pagamento:<br>${erros.join('<br>')}`, { erros });

		const { documentos } = await consulta.analisar(req, lido, dados, t);
		const aLancar = documentos.filter((d) => d.situacao === 'importar');
		if (!aLancar.length) {
			throw new ErroDoccob(422, 'Nenhum documento de cobrança do arquivo será lançado: todos já têm título, foram excluídos pela transportadora ou estão sem valor.', {
				ignorados: documentos.map((d) => ({ numero: d.numero, situacao: d.situacao, situacao_texto: d.situacao_texto })),
			});
		}
		const invalidos = aLancar.map((d) => [d.numero, vencimentos.erro(d.vencimento_titulo)]).filter(([, e]) => e).map(([n, e]) => `Documento ${n}: ${e}`);
		if (invalidos.length) throw new ErroDoccob(422, `Revise os vencimentos:<br>${invalidos.join('<br>')}`, { erros: invalidos });
		await tetoGastos.exigir(req, lancamentosTeto(documentos, dados), { transaction: t });

		const importados = [];
		for (const d of aLancar) {
			const valores = regras.colunasTitulo({ documento: d, dados, vencimento: d.vencimento_titulo, nomeArquivo: arquivo.nome, usuarioId: req.userId });
			const codigo = await colunas.inserir(t, b.FIN, 'ct_pagar', valores);
			importados.push({
				linha: d.linha, numero: d.numero, codigo, documento: valores.DOCUMENTO, valor: r2(d.valor), vencimento: d.vencimento_titulo,
				conhecimentos: d.conhecimentos.length, historico: valores.HISTORICO, ja_existia: d.existentes.length > 0,
			});
		}
		const ignorados = documentos.filter((d) => d.situacao !== 'importar')
			.map((d) => ({ linha: d.linha, numero: d.numero, situacao: d.situacao, situacao_texto: d.situacao_texto, existentes: d.existentes }));
		return {
			importados, ignorados, erros: lido.erros,
			fornecedor: { codigo: ctx.fornecedor.codigo, nome: ctx.fornecedor.nome },
			resumo: {
				documentos: documentos.length, importados: importados.length, ignorados: ignorados.length,
				valor: r2(importados.reduce((s, i) => s + i.valor, 0)),
				conhecimentos: importados.reduce((s, i) => s + i.conhecimentos, 0), erros: lido.erros.length,
			},
		};
	});
}

module.exports = { importar, lancamentosTeto };
