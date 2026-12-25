const b = require('../../financeiro/baixa/banco');
const colunas = require('../../vendas/nota_saida_nucleo/colunas');
const tetoGastos = require('../../financeiro/teto_gastos');
const contaCorrenteVendedor = require('../../vendas/conta_corrente_vendedor/faturamento');
const ocoren = require('../../vendas/ocoren/importacao');
const consulta = require('./consulta');
const regras = require('./regras');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Gravação da importação CONEMB (uFrmImportacaoArquivoConemb.pas, btnGravarClick), numa transação por arquivo: o
 * desktop gravava um conhecimento de cada vez sem transação, e um erro no meio deixava parte do arquivo lançada.
 *
 * Para cada conhecimento ainda não lançado:
 *  1. cad_nf do conhecimento (transação tipo H de entrada, fornecedor = emitente escolhido, TABELA 'C', número do arquivo);
 *  2. mvto_cte com o peso e os componentes do frete (regras.movimentos);
 *  3. contas a pagar pela forma de pagamento quando a transação gera financeiro (o desktop gerava as parcelas sempre que
 *     havia forma, mesmo com a transação sem financeiro);
 *  4. com o emitente cadastrado como fornecedor (transportadora): cada nota do conhecimento é procurada nas notas
 *     próprias não canceladas da empresa com aquela transportadora; achada uma só, vira nota referenciada (fatur_refer)
 *     e, se o rastreio dela ainda não tem coleta nem entrega, recebe a coleta na emissão do conhecimento, o código de
 *     rastreio (número da nota), a previsão do pedido e o histórico (ORIGEM_ACAO = ARQUIVO_CONEMB), com a pendência
 *     do AnyMarket e a fila da API SAX quando a integração está ativa com "Atualizar pedido com CONEMB".
 */

const { ErroConemb, r2 } = regras;
const ORIGEM_HISTORICO = 'ARQUIVO_CONEMB';
const TIPO_ACAO = 'Arquivo Conemb';
const DESCRICAO_HISTORICO = 'RASTREIO ATUALIZADO/GERADO AO PROCESSAR O ARQUIVO CONEMB';

const p2 = (v) => String(v).padStart(2, '0');
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
const ZERO = '0000-00-00 00:00:00';

/** AnyMarket ativo na empresa com "Atualizar pedido com CONEMB" e o pedido vindo dele (base sem a integração: não há). */
async function anyMarketAtivo(nota, t) {
	if (!nota.pedido) return false;
	try {
		const [ok] = await b.consultar(`SELECT 1 ok FROM ${b.PRI()}.integracao_anymarket i JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = :pedido
			WHERE i.EMPRESA_ID = :filial AND i.ATIVO = 'S' AND i.ATUALIZAR_PEDIDO_CONEMB = 'S'
			  AND IFNULL(o.COD_EXTERNO, 0) <> 0 AND o.ANYMARKET = 'S' LIMIT 1`, { pedido: nota.pedido, filial: nota.filial }, t);
		return !!ok;
	} catch (erro) {
		if (/doesn't exist|Unknown column/i.test(String(erro.message))) return false;
		throw erro;
	}
}

/** Pendência do AnyMarket (RASTREIO_TRANSPORTADORA) e fila da API SAX (RASTREIO_PEDIDO), como o desktop. */
async function avisarIntegracoes(rastreioId, nota, t) {
	if (!(await anyMarketAtivo(nota, t))) return [];
	const geradas = [];
	await b.executar(`INSERT INTO ${b.PRI()}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
		VALUES (:id, 'RASTREIO_TRANSPORTADORA', 'ANYMARKET', :agora, :filial, 20, '', 0, '')
		ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { id: rastreioId, agora: agora(), filial: nota.filial }, t);
	geradas.push('ANYMARKET:RASTREIO_TRANSPORTADORA');
	try {
		const [fila] = await b.consultar(`SELECT 1 ok FROM ${b.PRI()}.parametro_api_sax WHERE ID = 1 AND FILA_ATIVA = 'S'`, {}, t);
		if (fila) {
			await b.executar(`INSERT INTO ${b.PRI()}.fila_api_sax (DATA_OCORRENCIA, OBJETO, OBJETO_ID, DATA_CONSUMO)
				SELECT :agora, 'RASTREIO_PEDIDO', :id, NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${b.PRI()}.fila_api_sax
				  WHERE OBJETO = 'RASTREIO_PEDIDO' AND OBJETO_ID = :id AND (DATA_CONSUMO IS NULL OR DATA_CONSUMO = '1899-12-30 00:00:00'))`, { id: rastreioId, agora: agora() }, t);
			geradas.push('API_SAX:RASTREIO_PEDIDO');
		}
	} catch (erro) {
		if (!/doesn't exist|Unknown column/i.test(String(erro.message))) throw erro;
	}
	return geradas;
}

/**
 * Coleta da nota pelo conhecimento: só quando o rastreio não tem coleta nem entrega (desktop). Devolve
 * { rastreamentoId, antes, depois, integracoes } ou { pulado: motivo }.
 */
async function marcarColeta(nota, c, usuarioId, t) {
	const atual = await ocoren.rastreioDaNota(nota.nota, t);
	if (atual && (atual.coleta || atual.entrega)) return { pulado: atual.entrega ? 'já entregue' : 'coleta já marcada', rastreamentoId: atual.codigo };
	const coleta = `${c.emissao} 00:00:00`;
	const antes = atual ? { pedido: Number(atual.pedido) || 0, cod_rastreio: atual.cod_rastreio || '', coleta: null, previsao: atual.previsao } : null;
	const depois = {
		pedido: (antes && antes.pedido) || nota.pedido || 0,
		cod_rastreio: (antes && String(antes.cod_rastreio).trim()) || String(nota.numero),
		coleta,
		previsao: (antes && antes.previsao) || (await ocoren.previsaoDoPedido(nota.pedido, t)) || null,
	};
	const repl = { pedido: depois.pedido, nota: nota.nota, cod: String(depois.cod_rastreio).slice(0, 20), coleta, previsao: depois.previsao || ZERO, agora: agora() };
	let rastreamentoId;
	if (!atual) {
		rastreamentoId = await b.inserir(`INSERT INTO ${b.PRI()}.codigo_rastreamento (COD_ORCAMENTO, COD_NF, COD_RASTREIO, DATA_COLETA, DATA_PREVISAO_ENTREGA, DATA_ENTREGA, DATA_CADASTRO, OBSERVACOES)
			VALUES (:pedido, :nota, :cod, :coleta, :previsao, :zero, :agora, '')`, { ...repl, zero: ZERO }, t);
	} else {
		rastreamentoId = atual.codigo;
		await b.executar(`UPDATE ${b.PRI()}.codigo_rastreamento SET COD_ORCAMENTO = :pedido, COD_RASTREIO = :cod, DATA_COLETA = :coleta, DATA_PREVISAO_ENTREGA = :previsao
			WHERE CODIGO = :id`, { ...repl, id: rastreamentoId }, t);
	}
	await b.inserir(`INSERT INTO ${b.PRI()}.historico_codigo_rastreamento (CODIGO_RASTREAMENTO_ID, USUARIO_ID, DATA_HORA_ACAO, DATA_HORA_ARQUIVO, ORIGEM_ACAO, TIPO_ACAO, DESCRICAO)
		VALUES (:r, :u, :agora, :dh, :origem, :tipo, :descricao)`,
	{ r: rastreamentoId, u: Number(usuarioId) || 0, agora: agora(), dh: coleta, origem: ORIGEM_HISTORICO, tipo: TIPO_ACAO, descricao: DESCRICAO_HISTORICO }, t);
	const integracoes = await avisarIntegracoes(rastreamentoId, nota, t);
	return { rastreamentoId, antes, depois, integracoes };
}

async function gravarParcelas({ nf, c, dados, ctx, t }) {
	const lista = regras.parcelas({ total: c.valor_frete, forma: ctx.forma, emissao: c.emissao });
	const hoje = agora().slice(0, 10);
	const gravadas = [];
	for (const p of lista) {
		const documento = regras.documento(ctx.serie.nome, c.numero, p.parcela, lista.length);
		const codigo = await colunas.inserir(t, b.FIN, 'ct_pagar', {
			FILIAL: dados.empresa, DOCUMENTO: documento, FORNECEDOR: dados.fornecedor, COMPRADOR: dados.vendedor, VALOR: p.valor.toFixed(2),
			VENCIMENTO: p.vencimento, HISTORICO: '', CENTRO_CUSTO: dados.plano, DEPART: dados.centro_custo || 0, SERIE: ctx.serie.codigo,
			DATA_LANCAMENTO: hoje, CHAVE_MVTO: nf, PARCELA: p.parcela, TIPO_PAGAMENTO: dados.tipo_pagamento,
			COMPETENCIA: regras.competencia(c.emissao), JUROS: '0.00', DESCONTO: '0.00', PARCIAL: 'N',
		});
		gravadas.push({ codigo, documento, ...p });
	}
	return gravadas;
}

/** Notas do conhecimento: referenciadas e coleta no rastreio (só com o emitente cadastrado, como o desktop). */
async function vincularNotas({ nf, linha, dados, usuarioId, t }) {
	if (!linha.emitente) return [];
	const resultado = [];
	for (const x of linha.notas) {
		const achadas = await consulta.notasDaTransportadora({ empresa: dados.empresa, transportadora: linha.emitente.codigo, numero: x.numero, serie: x.serie }, t);
		if (achadas.length !== 1) {
			resultado.push({ numero: x.numero, serie: x.serie, situacao: achadas.length ? 'M' : 'N' });
			continue;
		}
		const nota = achadas[0];
		await b.executar(`INSERT INTO ${b.PRI()}.fatur_refer (REFERENCIADOR, REFERENCIADO) VALUES (:nf, :nota)`, { nf, nota: nota.nota }, t);
		const rastreio = await marcarColeta(nota, linha, usuarioId, t);
		resultado.push({ numero: x.numero, serie: x.serie, situacao: 'E', nota_id: nota.nota, pedido: nota.pedido, rastreio });
	}
	return resultado;
}

/** Lançamentos para o teto de gastos (mesmas parcelas que serão gravadas). */
function lancamentosTeto(linhas, dados, ctx) {
	if (!ctx.transacao.gera_financeiro) return [];
	return linhas.filter((l) => !l.existente).flatMap((l) => regras.parcelas({ total: l.valor_frete, forma: ctx.forma, emissao: l.emissao })
		.map((p) => ({ plano: dados.plano, centro: dados.centro_custo, projeto: 0, atividade: 0, competencia: regras.competencia(l.emissao), valor: p.valor })));
}

/**
 * POST /conemb/importar: grava o arquivo inteiro numa transação. Devolve
 * { importados: [...], existentes: [...], resumo, erros } (erros = linhas do arquivo que não foram lidas).
 */
async function importar(req, arquivo, corpo = {}) {
	const lido = consulta.lerArquivo(arquivo);
	const dados = consulta.dadosDoCorpo(corpo);
	const contaCorrente = [];
	const resposta = await b.emTransacao(null, async (t) => {
		const ctx = await consulta.contexto(req, dados, t);
		const erros = regras.conferirDados(dados, ctx);
		if (erros.length) throw new ErroConemb(422, `Revise os dados do faturamento:<br>${erros.join('<br>')}`, { erros });

		const linhas = await consulta.analisar(lido, dados, t);
		await tetoGastos.exigir(req, lancamentosTeto(linhas, dados, ctx), { transaction: t });
		await travaFiscal.exigirNovos(linhas.filter((l) => !l.existente).map((l) => ({ filial: dados.empresa, serie: ctx.serie.codigo, data: l.emissao })),
			'importar os conhecimentos', (m) => new ErroConemb(409, m, { erros: [m] }), t);

		const importados = [];
		const existentes = [];
		const momento = agora();
		for (const linha of linhas) {
			// O mesmo conhecimento duas vezes no arquivo: o segundo já encontra o primeiro gravado
			const ja = linha.existente || await consulta.existente({
				empresa: dados.empresa, serie: ctx.serie.codigo, numero: linha.numero, chave: linha.chave_cte,
				fornecedores: [dados.fornecedor, linha.emitente && linha.emitente.codigo],
			}, t);
			if (ja) { existentes.push({ linha: linha.linha, numero: linha.numero, rotulo: ja.rotulo, existente: ja }); continue; }

			const valores = regras.colunasNota({
				c: linha, dados, transacao: ctx.transacao, serie: ctx.serie, forma: ctx.transacao.gera_financeiro ? ctx.forma : null,
				endereco: ctx.fornecedor.endereco, emitente: linha.emitente && linha.emitente.codigo,
				remetente: linha.remetente && linha.remetente.codigo, usuarioId: req.userId, agora: momento,
			});
			const nf = await colunas.inserir(t, b.PRI, 'cad_nf', valores);
			for (const m of regras.movimentos(linha)) await colunas.inserir(t, b.PRI, 'mvto_cte', { CHAVE_MVTO: nf, ...m });
			const parcelas = ctx.transacao.gera_financeiro && ctx.forma ? await gravarParcelas({ nf, c: linha, dados, ctx, t }) : [];
			const notas = await vincularNotas({ nf, linha, dados, usuarioId: req.userId, t });
			// Frete cobrado do vendedor das notas transportadas (conta corrente do vendedor)
			contaCorrente.push(await contaCorrenteVendedor.lancar(t, { nota: nf }));
			importados.push({
				linha: linha.linha, nf, numero: linha.numero, rotulo: regras.rotulo(ctx.serie.nome, linha.numero), emissao: linha.emissao,
				valor: r2(linha.valor_frete), emitente: linha.emitente, remetente: linha.remetente, chave: linha.chave_cte, parcelas, notas,
			});
		}
		return {
			importados, existentes, erros: lido.erros,
			serie: ctx.serie, transacao: ctx.transacao, fornecedor: { codigo: ctx.fornecedor.codigo, nome: ctx.fornecedor.nome },
			resumo: {
				conhecimentos: linhas.length, importados: importados.length, existentes: existentes.length,
				valor: r2(importados.reduce((s, i) => s + i.valor, 0)),
				parcelas: importados.reduce((s, i) => s + i.parcelas.length, 0),
				notas_vinculadas: importados.reduce((s, i) => s + i.notas.filter((x) => x.situacao === 'E').length, 0),
				coletas: importados.reduce((s, i) => s + i.notas.filter((x) => x.rastreio && !x.rastreio.pulado).length, 0),
				erros: lido.erros.length,
			},
		};
	});
	for (const l of contaCorrente) await contaCorrenteVendedor.registrarLogs(req, l);
	return resposta;
}

module.exports = { importar, marcarColeta, avisarIntegracoes, lancamentosTeto, ORIGEM_HISTORICO, TIPO_ACAO, DESCRICAO_HISTORICO };
