const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const modulos = require('../../utils/modulos_cliente');
const { sqlComValores } = require('../../utils/filtro_avancado');
const { colunasValidas, colunasPadrao } = require('../../utils/colunas_grid');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const aprovacaoPagar = require('../../utils/aprovacao_pagar');
const alcada = require('../../services/financeiro/alcada/motor');
const juros = require('../../services/financeiro/baixa/juros');
const rt = require('../../services/financeiro/relatorio_titulos');
const pagar = require('./contas_pagar');
const cat = require('./relatorio_pagamentos_filtros');

/*
 * Financeiro > Relatórios gerenciais > Relatório de pagamentos (SAX Web): o relatório 386 do desktop
 * (FINANCEIRO/RelPagamentos.pas e os modelos relatorioPagarAnalitico*.fr3), sintético (uma linha por grupo) ou
 * analítico (os títulos com o subtotal de cada grupo), totalizado pelo que o usuário escolher.
 *
 *   GET /relatorio_pagamentos?tipo=sintetico|analitico&agrupar=&situacoes=pagos,pendentes,perdidos&filial=&fornecedor=
 *       &tipo_pagamento=&tipo_data=vencimento|pagamento|lancamento|competencia|perdido&data_inicial=&data_final=
 *       &posicao=AAAA-MM-DD&agrupamento=gerados|originadores|todos&fora_resultado=S&nome=R|F&avancado=&colunas=
 *       &texto=&ordem=&direcao=&offset=&limit=&somente_total=1
 *   GET /relatorio_pagamentos/opcoes    agrupamentos, situações, tipos de data, empresas liberadas
 *   GET /relatorio_pagamentos/filtros   catálogo do filtro avançado
 *
 * Regras do desktop mantidas: situações iguais às da listagem de Pagamentos (pendente = sem valor pago, desconto
 * diferente do valor, sem data de pagamento e fora de perdido; pago = com valor pago ou quitado só com desconto);
 * "Gerados" = não agrupado em outro título, "Originadores" = não gerado por agrupamento; "Posição em" (o "Retroativo"
 * do desktop): só títulos lançados até a data, com a situação daquele dia.
 *
 * Diferenças do desktop (decisões de 11/12/2026):
 *   - juros e multa dos títulos em aberto calculados pelo serviço único (services/financeiro/baixa/juros.js: carência e
 *     dias úteis do tipo de pagamento), até hoje ou até a "Posição em"; o relatório novo do desktop não calculava; título
 *     pago mostra os juros e a multa gravados na baixa;
 *   - visibilidade igual à da listagem de Pagamentos: empresas liberadas (no desktop o filtro ia para outra consulta e
 *     não valia), lista de fornecedores do colaborador, origem 143.07/162.01 e, sem a 115.23, só os aprovados nas
 *     empresas que usam a aprovação (o aprovador da alçada vê os da cadeia dele) — decisão 10a;
 *   - títulos sem plano financeiro entram; os planos fora do resultado só com fora_resultado=S;
 *   - por centro de custo, plano, projeto ou atividade, o título com rateio (ct_rateio) entra dividido pelas linhas do
 *     rateio, na proporção de cada uma (decisão 9a); o filtro avançado por plano, centro de custo, projeto ou atividade
 *     e os planos fora do resultado valem para cada parte do rateio: só a parte que atende entra (ajuste de 12/12/2026);
 *   - "Atividade" do desktop (do cadastro do fornecedor) fica no filtro avançado como "Atividade do fornecedor";
 *   - faixa de valores no filtro avançado (campo Valor), sem obrigar o analítico.
 *
 * Permissão 386.01 (Aba Financeiro > Relatório Gerencial > 386). Partes comuns com o relatório de recebimentos em
 * services/financeiro/relatorio_titulos.js; o resultado fica 3 minutos em memória por usuário e filtros.
 */

const PERMISSAO = '386.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Relatório Gerencial &gt; 386 - Relatório de pagamentos';
const VALORES = ['valor', 'desconto', 'juros', 'multa', 'valor_pago', 'total_atualizado'];
const AVISO_SEM_EMPRESA = 'Seu usuário não está vinculado a nenhuma empresa, por isso nenhum título aparece. Peça a um supervisor para vincular, no cadastro do seu colaborador, as empresas que você pode acessar.';
const cache = new Map();

const { PRI, PUB, FIN, consultar, n, iso, dataOu, inteiro, valida, semData, limpo, telefone, parametro, nomeEmpresa } = rt;

const negado = () => ({
	status: 403,
	corpo: { message: `Você não tem permissão para acessar o relatório de pagamentos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Visualizar (${PERMISSAO})</small>`, permissao: PERMISSAO },
});

/**
 * Visibilidade da listagem de Pagamentos (decisão 10a): fornecedores do colaborador, origem 143.07/162.01 e aprovação
 * (115.23 + alçada). Devolve as condições SQL (sem " AND ") e o aviso quando nada pode aparecer.
 */
async function acessoPagamentos(req) {
	const regras = [];
	let aviso = null;
	const forn = (await fornecedorColaborador.condicao(req, 'ct_pagar.FORNECEDOR')).replace(/^ AND /, '');
	if (forn) regras.push(forn);
	const origem = await pagar.condicaoOrigem(req, 'ct_pagar');
	if (origem) {
		regras.push(origem);
		if (origem === '1 = 0') aviso = 'Seu usuário não tem permissão para ver títulos a pagar gerados por faturamento (143.07) nem lançados manualmente (162.01), por isso nenhum título aparece.';
	}
	const aprov = await aprovacaoPagar.condicao(req, { liberado: 'ct_pagar.LIBERADO_PAGAMENTO', filial: 'ct_pagar.FILIAL' });
	if (aprov) {
		const daCadeia = (await alcada.titulosDoAprovador(req.userId).catch(() => [])).map(Number).filter((c) => c > 0);
		regras.push(daCadeia.length ? `(${aprov} OR ct_pagar.CODIGO IN (${daCadeia.join(',')}))` : aprov);
	}
	return { regras, aviso };
}

/** Permissão, filtros, visibilidade, filtro avançado e colunas da requisição. */
async function contexto(req) {
	if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return { erro: negado() };
	const q = req.query || {};

	const tipo = q.tipo === 'analitico' ? 'analitico' : 'sintetico';
	const agrupar = cat.AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'fornecedor';
	const sit = rt.situacoesDe(q, cat.SITUACOES);
	if (sit.erro) return { erro: sit.erro };
	const tipoData = cat.TIPOS_DATA[q.tipo_data] ? q.tipo_data : 'vencimento';
	const per = rt.periodo(q);
	if (per.erro) return { erro: per.erro };
	const emp = await rt.filiaisDoFiltro(req, q);
	if (emp.erro) return { erro: emp.erro };
	const av = await rt.avancadoDe(q, cat, req);
	if (av.erro) return { erro: av.erro };

	const acesso = await acessoPagamentos(req);
	if (emp.lista && !emp.lista.length && !acesso.aviso) acesso.aviso = AVISO_SEM_EMPRESA;

	const catalogoColunas = cat.colunas();
	const colunas = q.colunas ? colunasValidas(catalogoColunas, q.colunas) : colunasPadrao(catalogoColunas);
	const nomeParametro = await parametro('EXIBIR_NOME_CLI_FOR');
	const nome = ['R', 'F'].includes(q.nome) ? q.nome : (nomeParametro === 'F' ? 'F' : 'R');

	return {
		tipo, agrupar, situacoes: sit.lista, tipoData, ini: per.ini, fim: per.fim, posicao: per.posicao, filiais: emp.lista, avancado: av.compilado, acesso, colunas, nome,
		aviso: acesso.aviso,
		filtros: {
			fornecedor: inteiro(q.fornecedor),
			tipo_pagamento: inteiro(q.tipo_pagamento),
			agrupamento: ['originadores', 'todos'].includes(q.agrupamento) ? q.agrupamento : 'gerados',
			fora_resultado: q.fora_resultado === 'S',
		},
		hoje: iso(new Date()),
		usuario: n(req.userId),
	};
}

// Como a listagem de Pagamentos (controllers/financeiro/contas_pagar.js, SQL_PAGO/SQL_PENDENTE); a baixa com desconto
// maior que o valor (valor pago negativo, com data de pagamento) também conta como paga, em vez de sumir das situações.
const PAGO = `(IFNULL(ct_pagar.VALOR_PAGO, 0) > 0 OR ((IFNULL(ct_pagar.VALOR_PAGO, 0) <> 0 OR IFNULL(ct_pagar.DESCONTO, 0) = IFNULL(ct_pagar.VALOR, 0)) AND ${valida('ct_pagar.DATA_PGTO')}))`;

/** Condição de cada situação (com a "Posição em", a situação naquele dia). */
function condicaoSituacao(s, ctx) {
	if (ctx.posicao) {
		const pagoAte = `(${PAGO} AND ${valida('ct_pagar.DATA_PGTO')} AND ct_pagar.DATA_PGTO <= :posicao)`;
		const perdidoAte = `(${valida('ct_pagar.INADIMPLENCIA')} AND ct_pagar.INADIMPLENCIA <= :posicao)`;
		if (s === 'pagos') return pagoAte;
		if (s === 'perdidos') return perdidoAte;
		return `(NOT ${pagoAte} AND NOT ${perdidoAte})`;
	}
	if (s === 'pagos') return PAGO;
	if (s === 'perdidos') return valida('ct_pagar.INADIMPLENCIA');
	return `(IFNULL(ct_pagar.VALOR_PAGO, 0) = 0 AND IFNULL(ct_pagar.DESCONTO, 0) <> IFNULL(ct_pagar.VALOR, 0) AND ${semData('ct_pagar.DATA_PGTO')} AND ${semData('ct_pagar.INADIMPLENCIA')})`;
}

/** Condições e parâmetros (filtros da tela, visibilidade e filtro avançado). */
function condicoes(ctx) {
	const f = ctx.filtros;
	const cond = ['ct_pagar.CODIGO > 0'];
	const repl = {};
	const regraFiliais = rt.condicaoFiliais(ctx.filiais, 'ct_pagar.FILIAL');
	if (regraFiliais) cond.push(regraFiliais);

	if (ctx.posicao) {
		repl.posicao = ctx.posicao;
		cond.push('ct_pagar.DATA_LANCAMENTO <= :posicao');
	}
	if (ctx.situacoes.length < Object.keys(cat.SITUACOES).length || ctx.posicao) {
		cond.push(`(${ctx.situacoes.map((s) => condicaoSituacao(s, ctx)).join(' OR ')})`);
	}

	const coluna = cat.TIPOS_DATA[ctx.tipoData].coluna;
	if (ctx.ini) { cond.push(`${coluna} >= :ini`); repl.ini = cat.TIPOS_DATA[ctx.tipoData].mes ? `${ctx.ini.slice(0, 7)}-01` : ctx.ini; }
	if (ctx.fim) { cond.push(`${coluna} <= :fim`); repl.fim = ctx.fim; }

	if (f.agrupamento === 'gerados') cond.push('IFNULL(ct_pagar.AGRUP_DESTINO, 0) = 0');
	else if (f.agrupamento === 'originadores') cond.push('IFNULL(ct_pagar.AGRUP_ORIGEM, 0) = 0');

	// Planos fora do resultado: pelo plano de cada parte do rateio (o do título quando não tem rateio)
	if (!f.fora_resultado) cond.push(rt.sqlPartes('ct_pagar', 'PAGAR_ID').foraResultado);
	if (f.fornecedor) { cond.push('ct_pagar.FORNECEDOR = :fornecedor'); repl.fornecedor = f.fornecedor; }
	if (f.tipo_pagamento) { cond.push('ct_pagar.TIPO_PAGAMENTO = :tipo_pagamento'); repl.tipo_pagamento = f.tipo_pagamento; }

	cond.push(...ctx.acesso.regras);
	if (ctx.avancado && ctx.avancado.sql) cond.push(`(${sqlComValores(ctx.avancado, (v) => db_financeiro.escape(v))})`);
	return { cond, repl };
}

/** SELECT dos títulos (uma linha por parte do rateio que atende, rt.juntarPartes; os grupos e os juros são feitos em memória). */
function sqlTitulos(ctx, exibirFilial) {
	const { cond, repl } = condicoes(ctx);
	return {
		sql: `SELECT ct_pagar.CODIGO codigo, rta.ID rateio_id, ct_pagar.FILIAL filial, TRIM(ct_pagar.DOCUMENTO) documento, ct_pagar.PARCELA parcela,
			ct_pagar.FORNECEDOR fornecedor, TRIM(f.RAZAO_SOCIAL) fornecedor_razao, TRIM(f.NOME_FANTASIA) fornecedor_fantasia, TRIM(f.CNPJ) fornecedor_documento,
			f.CELULAR cel, f.TELEFONE fone, f.CREDITO fornecedor_credito, TRIM(f.BANCO) banco, TRIM(ba.NOME) banco_nome, TRIM(f.AGENCIA) agencia,
			TRIM(f.CONTA) conta, TRIM(f.NOME_TITULAR_CONTA) titular, TRIM(f.CHAVE_PIX) chave_pix,
			ct_pagar.COMPRADOR comprador, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) comprador_nome,
			ct_pagar.TIPO_PAGAMENTO tipo_pagamento, TRIM(tr.NOME) tipo_pagamento_nome,
			ct_pagar.CENTRO_CUSTO plano_financeiro, TRIM(SUBSTRING_INDEX(pf.NOME, '\\r', 1)) plano_financeiro_nome,
			ct_pagar.DEPART centro_custo, TRIM(cc.NOME) centro_custo_nome,
			ct_pagar.ID_PROJETO projeto, TRIM(pp.DESCRICAO) projeto_nome, ct_pagar.ID_ATIVIDADE atividade, TRIM(pa.DESCRICAO) atividade_desc,
			TRIM(${nomeEmpresa(exibirFilial)}) empresa_nome, ct_pagar.COMPETENCIA competencia,
			ct_pagar.DATA_LANCAMENTO data_lancamento, ct_pagar.VENCIMENTO vencimento, ct_pagar.DATA_PGTO data_pagamento,
			ct_pagar.INADIMPLENCIA data_perdido, ct_pagar.LIBERADO_PAGAMENTO liberado, ct_pagar.PROVISAO provisao,
			ct_pagar.VALOR valor, ct_pagar.DESCONTO desconto, ct_pagar.JUROS juros_gravado,
			ct_pagar.VALOR_MULTA multa_gravada, ct_pagar.VALOR_PAGO valor_pago,
			NULLIF(TRIM(CONVERT(CAST(LEFT(ct_pagar.HISTORICO, 200) AS CHAR CHARACTER SET latin1) USING utf8)), '') historico
		  FROM ${FIN()}.ct_pagar ct_pagar
		  ${rt.sqlPartes('ct_pagar', 'PAGAR_ID').join}
		  LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = ct_pagar.FORNECEDOR
		  LEFT JOIN ${PUB()}.bancos ba ON ba.CODIGO = f.BANCO AND TRIM(f.BANCO) <> ''
		  LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = ct_pagar.CENTRO_CUSTO AND ct_pagar.CENTRO_CUSTO > 0
		  LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = ct_pagar.DEPART AND ct_pagar.DEPART > 0
		  LEFT JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = ct_pagar.TIPO_PAGAMENTO
		  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = ct_pagar.COMPRADOR AND ct_pagar.COMPRADOR > 0
		  LEFT JOIN ${PUB()}.projeto pp ON pp.ID_PROJETO = ct_pagar.ID_PROJETO AND ct_pagar.ID_PROJETO > 0
		  LEFT JOIN ${PUB()}.projeto_atividades pa ON pa.ID_ATIVIDADE = ct_pagar.ID_ATIVIDADE AND ct_pagar.ID_ATIVIDADE > 0
		  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = ct_pagar.FILIAL
		 WHERE ${cond.join('\n		   AND ')}
		 LIMIT ${rt.LIMITE_LINHAS + 1}`,
		repl,
	};
}

/** Situação do título para a tela (na data de referência). */
function situacaoDe(t) {
	if (t.data_perdido) return 'perdido';
	if (t.valor_pago > 0 || (t.data_pagamento && (t.valor_pago !== 0 || t.desconto === t.valor))) return 'pago';
	return 'pendente';
}

/** Banco, agência, conta e titular do cadastro do fornecedor, numa linha. */
function dadosBancarios(l) {
	const banco = limpo(l.banco);
	const partes = [
		banco ? `Banco ${banco}${limpo(l.banco_nome) ? ` - ${limpo(l.banco_nome)}` : ''}` : '',
		limpo(l.agencia) ? `Ag. ${limpo(l.agencia)}` : '',
		limpo(l.conta) ? `Conta ${limpo(l.conta)}` : '',
		limpo(l.titular) ? `Titular: ${limpo(l.titular)}` : '',
	].filter(Boolean);
	return partes.length > 1 || banco ? partes.join(' · ') : '';
}

/**
 * Linha do título: datas, nomes, situação e, nos em aberto, juros e multa até a data de referência pelo serviço único
 * (carência e dias úteis do tipo de pagamento); nos pagos, os gravados na baixa.
 */
function montarTitulo(l, ctx, regras, dataRef) {
	const t = { ...l };
	for (const c of ['data_lancamento', 'vencimento', 'data_pagamento', 'data_perdido']) t[c] = dataOu(l[c]);
	for (const c of ['valor', 'desconto', 'valor_pago', 'fornecedor_credito']) t[c] = n(l[c]);
	for (const c of ['codigo', 'filial', 'parcela', 'fornecedor', 'comprador', 'tipo_pagamento', 'plano_financeiro', 'centro_custo', 'projeto', 'atividade']) t[c] = n(l[c]);
	// "Posição em": o pago depois da data estava em aberto naquele dia (sem o desconto, que no contas a pagar só é
	// gravado na baixa); o perdido depois também
	if (ctx.posicao) {
		if (t.data_pagamento && t.data_pagamento > ctx.posicao) { t.data_pagamento = null; t.valor_pago = 0; t.desconto = 0; }
		if (t.data_perdido && t.data_perdido > ctx.posicao) t.data_perdido = null;
	}
	const razao = limpo(l.fornecedor_razao);
	const fantasia = limpo(l.fornecedor_fantasia);
	t.fornecedor_nome = (ctx.nome === 'F' ? fantasia || razao : razao || fantasia) || (t.fornecedor ? `Fornecedor ${t.fornecedor}` : '(Sem fornecedor)');
	t.fornecedor_sub = ctx.nome === 'F' ? (razao !== t.fornecedor_nome ? razao : '') : (fantasia !== t.fornecedor_nome ? fantasia : '');
	t.fornecedor_telefone = telefone(l.cel) || telefone(l.fone);
	t.fornecedor_documento = limpo(l.fornecedor_documento);
	t.dados_bancarios = dadosBancarios(l);
	t.chave_pix = limpo(l.chave_pix);
	t.empresa_nome = t.filial ? `${t.filial} - ${limpo(l.empresa_nome) || 'Empresa'}` : '';
	rt.projetoAtividade(t, l.projeto_nome, l.atividade_desc);
	t.aprovado_texto = l.liberado === 'S' ? 'Sim' : 'Não';
	t.provisao_texto = l.provisao === 'S' ? 'Sim' : 'Não';
	t.situacao = situacaoDe(t);
	t.linha = String(t.codigo);
	t.cheques = '';

	if (t.situacao === 'pago') {
		t.juros = n(l.juros_gravado);
		t.multa = n(l.multa_gravada);
		t.dias_atraso = juros.diasDeAtraso(t.vencimento, t.data_pagamento);
	} else if (t.situacao === 'perdido') {
		t.juros = 0;
		t.multa = 0;
		t.dias_atraso = 0;
	} else {
		const c = juros.calcular({ valor: t.valor, vencimento: t.vencimento }, regras.get(t.tipo_pagamento), dataRef);
		t.juros = c.juros;
		t.multa = c.multa;
		t.dias_atraso = c.dias_atraso;
	}
	t.total_atualizado = t.valor - t.desconto + t.juros + t.multa;
	t.centro_plano_chave = `${t.centro_custo}/${t.plano_financeiro}`;
	t.centro_plano_nome = `${t.centro_custo_nome || '(Sem centro de custo)'} / ${t.plano_financeiro_nome || '(Sem plano financeiro)'}`;
	for (const c of ['fornecedor_razao', 'fornecedor_fantasia', 'cel', 'fone', 'juros_gravado', 'multa_gravada', 'atividade_desc',
		'banco', 'banco_nome', 'agencia', 'conta', 'titular', 'liberado', 'provisao']) delete t[c];
	return t;
}

/** Cheques emitidos ligados a cada título (contas_cheques E/P), como o "Exibir cheques a pagar" do desktop. */
async function anexarCheques(titulos) {
	const codigos = [...new Set(titulos.map((t) => t.codigo))];
	if (!codigos.length) return;
	const porTitulo = new Map();
	for (let i = 0; i < codigos.length; i += 5000) {
		const linhas = await consultar(`SELECT cc.CT_PAGAR_RECEB titulo, TRIM(ce.NUM_CHEQUE) numero, ce.VALOR valor, TRIM(cm.NOME) conta
			FROM ${FIN()}.contas_cheques cc
			JOIN ${FIN()}.che_emit ce ON ce.CODIGO = cc.CHEQ_EMIT_RECEB
			LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = ce.CONTA
			WHERE cc.EMIT_RECEB = 'E' AND cc.PAGAR_RECEB = 'P' AND cc.CT_PAGAR_RECEB IN (:lote)
			ORDER BY cc.CT_PAGAR_RECEB, ce.NUM_CHEQUE`, { lote: codigos.slice(i, i + 5000) }).catch(() => []);
		for (const l of linhas) {
			const k = n(l.titulo);
			const texto = `Nº ${limpo(l.numero)} ${n(l.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}${limpo(l.conta) ? ` (${limpo(l.conta)})` : ''}`;
			porTitulo.set(k, [...(porTitulo.get(k) || []), texto]);
		}
	}
	for (const t of titulos) t.cheques = (porTitulo.get(t.codigo) || []).join('; ');
}

/** Rateio (decisão 9a): o título com rateio entra dividido na proporção de cada linha (services/financeiro/relatorio_titulos.js). */
async function aplicarRateio(titulos, opcoes = {}) {
	const partes = await rt.aplicarRateio(titulos, { coluna: 'PAGAR_ID', valores: VALORES, ...opcoes });
	for (const t of partes) {
		t.centro_plano_chave = `${t.centro_custo}/${t.plano_financeiro}`;
		t.centro_plano_nome = `${t.centro_custo_nome || '(Sem centro de custo)'} / ${t.plano_financeiro_nome || '(Sem plano financeiro)'}`;
	}
	return partes;
}

/** Resultado (títulos já montados e agrupados), com cache de 3 minutos por usuário e filtros. */
function resultado(ctx, req) {
	const chave = JSON.stringify([rt.P(), ctx.usuario, ctx.agrupar, ctx.situacoes, ctx.tipoData, ctx.ini, ctx.fim, ctx.posicao, ctx.filiais,
		ctx.filtros, ctx.nome, ctx.acesso.regras, ctx.hoje, req.query.avancado || '']);
	const a = cat.AGRUPAMENTOS[ctx.agrupar];
	return rt.cacheado(cache, chave, a, async () => {
		const exibirFilial = await parametro('EXIBIR_NOME_FILIAL');
		const s = sqlTitulos(ctx, exibirFilial);
		const brutas = await consultar(s.sql, s.repl);
		if (brutas.length > rt.LIMITE_LINHAS) return { excedeu: true };
		const { linhas, atende } = rt.juntarPartes(brutas);
		if (linhas.length > rt.LIMITE_TITULOS) return { excedeu: true };
		const regras = await juros.regras(null, linhas.map((l) => l.tipo_pagamento)).catch(() => new Map());
		const dataRef = ctx.posicao || ctx.hoje;
		let titulos = linhas.map((l) => montarTitulo(l, ctx, regras, dataRef));
		await anexarCheques(titulos);
		// Só as partes do rateio que atendem às condições; dividido nos agrupamentos pelo rateio
		titulos = await aplicarRateio(titulos, { atende, dividir: !!a.rateio });
		return { titulos, data_referencia: dataRef };
	});
}

const CONFIG = {
	agrupamentos: cat.AGRUPAMENTOS,
	get colunas() { return cat.colunas(); },
	valores: VALORES,
	extras: ['fornecedor_credito'],
	total: 'total_atualizado',
	texto: (t) => `${t.fornecedor_nome} ${t.fornecedor_sub} ${t.documento} ${t.grupo_nome} ${t.codigo}`,
	extraGrupo: (itens, a) => (a === cat.AGRUPAMENTOS.fornecedor ? { fornecedor_credito: n(itens[0].fornecedor_credito) } : {}),
};

module.exports.listar = async function (req, res) {
	try {
		const ctx = await contexto(req);
		if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
		return rt.responder(res, ctx, await resultado(ctx, req), req.query, CONFIG);
	} catch (erro) {
		console.error('Erro em relatorio_pagamentos:', erro);
		res.status(500).json({ message: 'Erro ao montar o relatório de pagamentos.' });
	}
};

module.exports.opcoes = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
			const e = negado();
			return res.status(e.status).json(e.corpo);
		}
		const [empresas, projeto, nome, tipos] = await Promise.all([
			rt.empresasDoUsuario(req),
			modulos.ativo('projeto').catch(() => false),
			parametro('EXIBIR_NOME_CLI_FOR'),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${FIN()}.tip_rece WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
		]);
		res.json({
			agrupamentos: cat.agrupamentosPublicos({ projeto }),
			situacoes: Object.entries(cat.SITUACOES).map(([valor, texto]) => ({ valor, texto })),
			tipos_data: Object.entries(cat.TIPOS_DATA).map(([valor, t]) => ({ valor, texto: t.rotulo })),
			empresas,
			tipos_pagamento: tipos,
			nome_exibido: nome === 'F' ? 'F' : 'R',
		});
	} catch (erro) {
		console.error('Erro em relatorio_pagamentos/opcoes:', erro);
		res.status(500).json({ message: 'Erro ao carregar as opções do relatório.' });
	}
};

module.exports.filtros = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO, req.userId).catch(() => false))) {
		const e = negado();
		return res.status(e.status).json(e.corpo);
	}
	return cat.catalogo(req, res);
};

// Visibilidade e condição de título pago reaproveitadas pela Análise por centro de custo (analise_centro_custo.js)
module.exports.acessoPagamentos = acessoPagamentos;
module.exports.SQL_PAGO = PAGO;

// Para os testes
module.exports._interno = { contexto, condicoes, condicaoSituacao, sqlTitulos, montarTitulo, aplicarRateio, anexarCheques, acessoPagamentos, cache };
