const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const R = require('./projeto_resumo');
const S = require('../../utils/projeto_saude');
const retrabalhos = require('./projeto_retrabalhos');

/*
 * Projetos > Consultas > Painel do projeto (SAX Web): análise do andamento e do resultado de UM projeto.
 * Decisões em docs/projetos/painel_projeto_proposta.md (seção "Decisões aprovadas e etapa 1").
 *
 *   GET /projeto/:id/analise           faixa, andamento, resultado, no período, séries mensais, previsto × realizado
 *   GET /projeto/:id/analise/:secao    listas leves paginadas: recebimentos, pagamentos, orcamentos_pedidos, ops,
 *                                      atividades, equipe, vendas_vendedor, sem_atividade, horas (com por_tarefa) e
 *                                      burndown (etapa 6 da gestão de projetos) e retrabalhos (./projeto_retrabalhos.js)
 *
 * Etapa 6 (docs/projetos/gestao_projetos_decisoes.md): `andamento` traz a saúde com o motivo, o avanço físico das
 * tarefas × tempo × financeiro, atrasos, próximo marco, desvio da linha de base e o financeiro (custo estimado ×
 * realizado com a mão de obra), todos de utils/projeto_saude.js — a mesma fonte do Resumo dos projetos e da tela
 * inicial. Nomes de tarefas e marcos só para quem vê as tarefas do projeto (1045.01 e participante ou 1045.07).
 *
 * As duas exigem 1023.01 (403). Projeto é cadastro compartilhado (sem empresa): 404 só para projeto inexistente ou
 * para a `empresa` pedida que não está liberada ao usuário. Os números vêm das MESMAS consultas da prévia, do realizado
 * do cadastro, da carteira e do Resumo dos projetos (./projeto_resumo.js), com as empresas liberadas e a visibilidade
 * de cada tela de origem; cada bloco sem a permissão da tela de origem volta { bloqueado, permissao, mensagem }
 * (pagar 115.01, receber 102.01, vendas 017.03/019.03, OPs 424.01, atividades 1033.01, comissões 365.01 - Relatório de
 * comissões; sobre o pedido ou sobre o faturamento conforme COMIS_ORC). Uma consulta agregada por bloco, todas em paralelo; listas com JOIN para os nomes (sem N+1).
 *
 * Período opcional (inicio/fim, AAAA-MM-DD): vale para `no_periodo` e para as seções; faixa, andamento, resultado e
 * séries são sempre do projeto inteiro. Rateio (ct_rateio) fora, como a prévia e o relatório do desktop: o título
 * entra pelo ID_PROJETO dele.
 *
 * Nenhuma consulta usa parâmetros nomeados: números e datas entram conferidos (R.lit) e o texto, escapado.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const PRO = () => bancoEmpresa.banco('producao');
const consultar = (sql) => db.query(sql, { type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = R.valor;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const dataValida = (s) => DATA.test(String(s || '')) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === String(s);
const pct = (parte, todo) => (todo > 0 ? Math.round((parte / todo) * 1000) / 10 : null);

const PERMISSAO_CONSULTAR = '1023.01';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1023 - Projetos (obras) &gt; Marcar Consultar (1023.01)';
const COMISSOES = {
	codigo: '365.01', acao: 'ver as comissões (Relatório de comissões)',
	caminho: 'Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 365 - Relatório de comissões &gt; Marcar Acessar (365.01)',
};
const SITUACOES_VENDA = { EA: 'Em aberto', RE: 'Reprovado', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Faturado', BM: 'Baixado', CA: 'Cancelado' };
const TIPOS_VENDA = { 1: 'Orçamento', 2: 'Orçamento (gerado fora do sistema)', 3: 'Ordem de serviço', 4: 'Contrato', 5: 'Devolução' };
// O orçamento aprovado é o pedido de venda: o nome do tipo acompanha a situação (o pedido não é outro registro no SAX)
const PEDIDO = new Set(['AI', 'AP', 'FP', 'FI', 'BM']);
const tipoVenda = (tipo, situacao) => ((Number(tipo) === 1 || Number(tipo) === 2) && PEDIDO.has(situacao)
	? (Number(tipo) === 2 ? 'Pedido (gerado fora do sistema)' : 'Pedido') : TIPOS_VENDA[tipo] || null);
// Grupo de situação das seções de orçamentos/pedidos (decisão 12)
const GRUPOS_VENDA = {
	em_aberto: "c.SITUACAO = 'EA'", reprovados: "c.SITUACAO = 'RE'", a_faturar: "c.SITUACAO IN ('AI', 'AP')",
	faturados: "c.SITUACAO IN ('FI', 'FP')", baixa_manual: "c.SITUACAO = 'BM'", cancelados: "c.SITUACAO = 'CA'", vendidos: R.VENDIDO,
};
const SECOES = ['recebimentos', 'pagamentos', 'orcamentos_pedidos', 'ops', 'atividades', 'equipe', 'vendas_vendedor', 'sem_atividade', 'horas', 'burndown', 'retrabalhos'];
const PERMISSAO_CUSTO_HORAS = '1046.04';
const MAX_MESES = 36;

const semPermissao = (res) => res.status(403).json({
	message: `Você não tem permissão para consultar projetos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO}</small>`,
});

/** Período opcional da análise: { ini, fim } ou null; { erros } se inválido. */
function periodo(q) {
	const ini = String(q.inicio || q.data_inicial || '');
	const fim = String(q.fim || q.data_final || '');
	if (!ini && !fim) return null;
	const erros = [];
	if (!dataValida(ini)) erros.push('Informe a data inicial do período (AAAA-MM-DD).');
	if (!dataValida(fim)) erros.push('Informe a data final do período (AAAA-MM-DD).');
	if (!erros.length && fim < ini) erros.push('A data final é anterior à inicial.');
	if (!erros.length && R.dias(ini, fim) > 3660) erros.push('O período pode ter até 10 anos.');
	return erros.length ? { erros } : { ini, fim };
}

/**
 * Comum às duas rotas: permissão, projeto, empresa e período. Devolve o contexto ou null (resposta já enviada).
 */
async function preparar(req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) { semPermissao(res); return null; }
	const q = req.query || {};
	const per = periodo(q);
	if (per && per.erros) { res.status(422).json({ message: per.erros.join(' '), erros: per.erros }); return null; }
	const empresa = n(q.empresa || q.filial);
	if (empresa && !(await filiais.liberada(req, empresa))) { res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' }); return null; }
	const codigo = n(helper.verificarDecodificarPk(req.params.id));
	const cadastro = require('./projeto');
	const projeto = codigo > 0 ? await cadastro.carregar(codigo, await filiais.condicao(req, 'x.FILIAL')) : null;
	if (!projeto) { res.status(404).json({ message: 'Projeto não encontrado.' }); return null; }
	const regras = await cadastro.regrasCadastro();
	const ctx = await R.contexto(req, { empresa, produtosResumo: regras.produtos_resumo });
	return { q, per, empresa, codigo, projeto, regras, ctx, usuario: n(req.userId) };
}

// ---------- Consultas da análise (um projeto) ----------
// OR nas duas colunas (não "n IN (col1, col2)"): o MySQL usa os dois índices (index_merge)
const doProjeto = (codigo) => `(c.ID_PROJETO = ${Number(codigo)} OR c.PROJETO_SERVICO_ID = ${Number(codigo)})`;
const PAGO = R.PAGO;
const ABERTO = R.ABERTO;

/** Séries mensais de um título (ct_receb/ct_pagar): realizado pela data do pagamento, previsto (em aberto) pelo vencimento. */
const sqlSerie = (tabela, bloco, codigo) => `SELECT DATE_FORMAT(IF(${PAGO}, x.DATA_PGTO, x.VENCIMENTO), '%Y-%m') mes,
		COALESCE(SUM(IF(${PAGO}, x.VALOR_PAGO, 0)), 0) realizado, COALESCE(SUM(IF(${PAGO}, 0, x.VALOR)), 0) previsto
	FROM ${FIN()}.${tabela} x
	WHERE x.ID_PROJETO = ${Number(codigo)} AND IFNULL(x.AGRUP_DESTINO, 0) = 0${bloco.cond}
		AND IF(${PAGO}, x.DATA_PGTO, x.VENCIMENTO) > '1900-01-01'
	GROUP BY mes`; // baixas-somente-leitura

/** Custo dos itens: dos pedidos vendidos (pro_orca) e das notas de venda (mvto_produtos), como a "Relação de vendas" do desktop. */
const sqlCustos = (bloco, codigo) => `SELECT
	(SELECT COALESCE(SUM(po.CUSTO_MEDIO * po.QUANTIDADE), 0) FROM ${PRI()}.cad_orca c JOIN ${PRI()}.pro_orca po ON po.ORCAMENTO = c.CODIGO
		WHERE ${doProjeto(codigo)} AND ${R.VENDIDO}${bloco.cond}) custo_pedidos,
	(SELECT COALESCE(SUM(mp.CUSTO_MEDIO * mp.QUANTIDADE), 0)
		FROM (SELECT DISTINCT pn.NF FROM ${PRI()}.cad_orca c JOIN ${PRI()}.pedidos_nf pn ON pn.PEDIDO = c.CODIGO AND pn.COMP_VEND = 'V'
			WHERE ${doProjeto(codigo)} AND ${R.VALIDO}${bloco.cond}) z
		JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = z.NF AND ${R.NOTA_VENDA()}
		JOIN ${PRI()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND IFNULL(mp.CANCELADA, 'N') <> 'S') custo_faturado`;

/*
 * Comissões do projeto, conforme o parâmetro do sistema COMIS_ORC (como o SAX desktop; docs/comissoes/levantamento.md):
 *   S (sobre o pedido)       comis_gerorca dos pedidos vendidos do projeto (base e valor por vendedor, por COD_PED);
 *   N (sobre o faturamento)  comis_ger das notas de venda ligadas aos pedidos do projeto (por item da nota × vendedor,
 *                            por COD_NF) — o mesmo vínculo nota → pedido do "faturado pelas notas".
 * Nos dois modos, comis_pgto (as comissões a pagar, por nota/parcela) dá o gerado, o pago (comis_paga) e o liberado.
 * Nota ligada a pedidos de dois projetos entra inteira em cada um: `notas_compartilhadas` avisa quantas são.
 */
const PERIODO_PEDIDO = (per) => (per ? ` AND DATE(c.DATA_CADASTRO) BETWEEN ${R.lit(per.ini)} AND ${R.lit(per.fim)}` : '');
const PERIODO_NOTA = (per) => (per ? ` AND DATE(nf.DATA_EMISSAO) BETWEEN ${R.lit(per.ini)} AND ${R.lit(per.fim)}` : '');
/** Notas de venda do projeto (cada uma uma vez), pelos pedidos não cancelados visíveis ao usuário. Coluna NF. */
const notasDoProjeto = (bloco, codigo, per) => `SELECT DISTINCT pn.NF FROM ${PRI()}.cad_orca c
	JOIN ${PRI()}.pedidos_nf pn ON pn.PEDIDO = c.CODIGO AND pn.COMP_VEND = 'V'
	JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = pn.NF AND ${R.NOTA_VENDA()}
	WHERE ${doProjeto(codigo)} AND ${R.VALIDO}${bloco.cond}${PERIODO_NOTA(per)}`;

/** Comissão gerada: sobre o pedido (comis_gerorca) ou sobre o faturamento (comis_ger). */
function sqlComissoes(bloco, codigo, { modo = 'pedido', porVendedor = false, per = null } = {}) {
	const vend = porVendedor ? 'g.VEND codigo, ' : '';
	const grupo = porVendedor ? ' GROUP BY g.VEND' : '';
	if (modo === 'pedido') {
		return `SELECT ${vend}COUNT(DISTINCT g.VEND) vendedores, COUNT(DISTINCT g.COD_PED) pedidos, COUNT(DISTINCT g.COD_PED) documentos,
			COALESCE(SUM(g.BASE), 0) base, COALESCE(SUM(g.COMISSAO), 0) comissao
		FROM ${PRI()}.cad_orca c JOIN ${PRI()}.comis_gerorca g ON g.COD_PED = c.CODIGO
		WHERE ${doProjeto(codigo)} AND ${R.VENDIDO}${bloco.cond}${PERIODO_PEDIDO(per)}${grupo}`;
	}
	return `SELECT ${vend}COUNT(DISTINCT g.VEND) vendedores, COUNT(DISTINCT g.COD_NF) notas, COUNT(DISTINCT g.COD_NF) documentos,
		COALESCE(SUM(g.BASE), 0) base, COALESCE(SUM(g.COMISSAO), 0) comissao
	FROM (${notasDoProjeto(bloco, codigo, per)}) z JOIN ${PRI()}.comis_ger g ON g.COD_NF = z.NF${grupo}`;
}

/** Comissões a pagar das notas do projeto (comis_pgto): gerada, paga e liberada (e o liberado ainda não pago). */
const sqlComissoesPgto = (bloco, codigo, { porVendedor = false, per = null } = {}) => `SELECT ${porVendedor ? 'p.VEND codigo, ' : ''}
		COALESCE(SUM(p.COMISSAO), 0) gerada, COALESCE(SUM(p.comis_paga), 0) paga,
		COALESCE(SUM(IF(p.LIBERADO = 'S', p.COMISSAO, 0)), 0) liberada,
		COALESCE(SUM(IF(p.LIBERADO = 'S' AND p.comis_paga < p.COMISSAO, p.COMISSAO - p.comis_paga, 0)), 0) liberada_a_pagar
	FROM (${notasDoProjeto(bloco, codigo, per)}) z JOIN ${PRI()}.comis_pgto p ON p.COD_NF = z.NF${porVendedor ? ' GROUP BY p.VEND' : ''}`;

/** Notas de venda do projeto que também estão ligadas a pedidos de outro projeto (contam inteiras em cada um). */
const sqlNotasCompartilhadas = (bloco, codigo) => `SELECT COUNT(*) notas, COALESCE(SUM(nf.TOTAL_NF), 0) valor
	FROM (${notasDoProjeto(bloco, codigo)}) z JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = z.NF
	WHERE EXISTS (SELECT 1 FROM ${PRI()}.pedidos_nf p2 JOIN ${PRI()}.cad_orca c2 ON c2.CODIGO = p2.PEDIDO
		WHERE p2.NF = z.NF AND p2.COMP_VEND = 'V' AND c2.SITUACAO <> 'CA'
			AND NOT (c2.ID_PROJETO = ${Number(codigo)} OR c2.PROJETO_SERVICO_ID = ${Number(codigo)}) AND (c2.ID_PROJETO > 0 OR c2.PROJETO_SERVICO_ID > 0))`;

/** COMIS_ORC (parâmetros do sistema): 'pedido' com S, 'faturamento' com N ou vazio (o padrão do desktop). */
async function modoComissao() {
	const s = await require('../../utils/parametros_cliente').sistema();
	return String((s && s.COMIS_ORC) || '').trim().toUpperCase() === 'S' ? 'pedido' : 'faturamento';
}

/** Papel do usuário e dados de exibição que o carregar() do cadastro não traz (cor do status, fantasia e cidade do cliente). */
const sqlExtras = (codigo, usuario) => `SELECT ${require('./projeto_carteira')._interno.PAPEL(usuario)} papel,
		(SELECT st.COR FROM ${PUB()}.cad_status st WHERE st.CODIGO = projeto.LIG_ID_STATUS AND projeto.LIG_ID_STATUS > 0) status_cor,
		cl.APELIDO cliente_fantasia, cl.CIDADE cliente_cidade, cl.ESTADO cliente_uf,
		v.TELEFONE responsavel_telefone, v.CELULAR responsavel_celular, v.EMAIL responsavel_email
	FROM ${PUB()}.projeto projeto
	LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = projeto.LIG_ID_CLIENTE AND projeto.LIG_ID_CLIENTE > 0
	LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = projeto.LIG_ID_RESPONSAVEL AND projeto.LIG_ID_RESPONSAVEL > 0
	WHERE projeto.ID_PROJETO = ${Number(codigo)}`;

const texto = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());

/** Faixa do projeto: identificação, papel do usuário, prazos e planejamento. */
function faixa(p, ex) {
	const h = R.hoje();
	const atrasado = !!(p.data_fim_estimado && !p.data_fim_real && p.data_fim_estimado < h);
	return {
		codigo: p.id_projeto, descricao: p.descricao, ativo: p.ativo,
		status: p.lig_id_status ? { codigo: p.lig_id_status, nome: p.nome_status || null, cor: ex.status_cor === null || ex.status_cor === undefined ? null : n(ex.status_cor) } : null,
		cliente: p.lig_id_cliente > 0 ? {
			codigo: p.lig_id_cliente, nome: p.nome_cliente || null, fantasia: texto(ex.cliente_fantasia),
			cidade: texto(ex.cliente_cidade), uf: texto(ex.cliente_uf),
		} : null,
		responsavel: p.lig_id_responsavel > 0 ? {
			codigo: p.lig_id_responsavel, nome: p.nome_responsavel || null,
			telefone: texto(ex.responsavel_telefone), celular: texto(ex.responsavel_celular), email: texto(ex.responsavel_email),
		} : null,
		centro_custo: p.id_centrocusto > 0 ? { codigo: p.id_centrocusto, nome: p.nome_centro_custo || null } : null,
		fornecedor: p.fornecedor_id > 0 ? { codigo: p.fornecedor_id, nome: p.nome_fornecedor || null } : null,
		papel: ex.papel || null,
		data_cadastro: p.data_cadastro, data_aprovacao: p.data_aprovacao,
		prazos: {
			inicio_estimado: p.data_inicio_estimado, fim_estimado: p.data_fim_estimado, inicio_real: p.data_inicio_real, fim_real: p.data_fim_real,
			atrasado, dias_atraso: atrasado ? R.dias(p.data_fim_estimado, h) : 0,
			andamento: p.data_fim_real ? 'concluido' : p.data_inicio_real ? 'em_andamento' : 'nao_iniciado',
		},
		planejamento: {
			esforco_estimado: p.esforco_estimado, esforco_real: p.esforco_real, custo_estimado: p.custo_estimado, custo_real: p.custo_real,
			receita_estimada: p.receita_estimada, receita_real: p.receita_real, faturamento_estimado: p.faturamento_estimado,
			qtde_clientes_estimado: p.qtde_clientes_estimado,
		},
	};
}

/** % do prazo decorrido: do início (real ou estimado) até hoje (ou o fim real) ÷ dias previstos até o fim estimado. */
function prazo(p) {
	const h = R.hoje();
	const inicio = p.data_inicio_real || p.data_inicio_estimado || null;
	const fim = p.data_fim_estimado || null;
	if (!inicio || !fim) return { situacao: p.data_fim_real ? 'concluido' : 'sem_prazo', percentual: null, dias_previstos: null, dias_decorridos: null, dias_restantes: null, dias_atraso: 0, inicio, fim };
	const previstos = Math.max(R.dias(inicio, fim), 0);
	const ate = p.data_fim_real || h;
	const decorridos = Math.max(R.dias(inicio, ate), 0);
	const atraso = !p.data_fim_real && fim < h ? R.dias(fim, h) : 0;
	return {
		situacao: p.data_fim_real ? 'concluido' : atraso > 0 ? 'atrasado' : inicio > h ? 'nao_iniciado' : 'em_andamento',
		inicio, fim, dias_previstos: previstos, dias_decorridos: decorridos,
		dias_restantes: p.data_fim_real ? 0 : Math.max(R.dias(h, fim), 0), dias_atraso: atraso,
		percentual: previstos > 0 ? Math.round((decorridos / previstos) * 1000) / 10 : (decorridos > 0 ? 100 : 0),
	};
}

const mesesEntre = (de, ate) => {
	const lista = [];
	let [a, m] = de.split('-').map(Number);
	const [af, mf] = ate.split('-').map(Number);
	while (a < af || (a === af && m <= mf)) { lista.push(`${a}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; a += 1; } }
	return lista;
};

/**
 * Séries mensais: recebido × pago (pela data do pagamento), a receber × a pagar (em aberto, pelo vencimento — a
 * previsão de caixa; o vencido fica no mês do vencimento), saldo acumulado realizado e previsto. Do início do projeto
 * (ou do primeiro título) ao fim estimado (ou ao último título); acima de 36 meses agrupa por trimestre.
 */
function series(p, rec, pag) {
	if (!rec && !pag) return null;
	const mapa = {};
	for (const [lado, linhas] of [['receber', rec], ['pagar', pag]]) {
		for (const l of linhas || []) {
			if (!l.mes) continue;
			const m = mapa[l.mes] || (mapa[l.mes] = { receber: { realizado: 0, previsto: 0 }, pagar: { realizado: 0, previsto: 0 } });
			m[lado].realizado += n(l.realizado);
			m[lado].previsto += n(l.previsto);
		}
	}
	const limites = Object.keys(mapa);
	for (const d of [p.data_inicio_real || p.data_inicio_estimado, p.data_fim_estimado]) if (d) limites.push(d.slice(0, 7));
	if (!limites.length) return { agrupamento: 'mes', meses: [] };
	limites.sort();
	let meses = mesesEntre(limites[0], limites[limites.length - 1]);
	const agrupar = meses.length > MAX_MESES;
	const chave = (mes) => (agrupar ? `${mes.slice(0, 4)}-T${Math.ceil(Number(mes.slice(5, 7)) / 3)}` : mes);
	const grupos = new Map();
	for (const mes of meses) {
		const k = chave(mes);
		const g = grupos.get(k) || { periodo: k, recebido: 0, pago: 0, a_receber: 0, a_pagar: 0 };
		const v = mapa[mes];
		if (v) { g.recebido += v.receber.realizado; g.pago += v.pagar.realizado; g.a_receber += v.receber.previsto; g.a_pagar += v.pagar.previsto; }
		grupos.set(k, g);
	}
	let acumulado = 0;
	let previsto = 0;
	meses = [...grupos.values()].map((g) => {
		acumulado += g.recebido - g.pago;
		previsto += g.recebido - g.pago + g.a_receber - g.a_pagar;
		return {
			periodo: g.periodo,
			recebido: rec ? r2(g.recebido) : null, pago: pag ? r2(g.pago) : null,
			a_receber: rec ? r2(g.a_receber) : null, a_pagar: pag ? r2(g.a_pagar) : null,
			saldo_acumulado: rec && pag ? r2(acumulado) : null, saldo_previsto: rec && pag ? r2(previsto) : null,
		};
	});
	return { agrupamento: agrupar ? 'trimestre' : 'mes', meses };
}

/** GET /projeto/:id/analise */
/** Bloco de horas do painel; null se a leitura falhar (ex.: base sem o script das horas), sem derrubar o painel. */
async function horasDoProjeto(req, codigo) {
	try {
		return await require('./projeto_apontamento').horasDoProjeto(req, codigo);
	} catch (erro) {
		console.error('Painel do projeto: horas apontadas indisponíveis:', erro && erro.message);
		return null;
	}
}

/**
 * Indicadores da etapa 6 de um projeto (utils/projeto_saude.js): componentes, saúde, atrasos, próximo marco, linha de
 * base e financeiro. null na base sem as tabelas das etapas 1 a 4 (o painel segue com o resto) ou se a leitura falhar.
 * podePagar: 115.01 (valor pago em R$); a mão de obra em R$ só com 1046.04.
 */
async function indicadoresDoProjeto(req, codigo, { podePagar }) {
	try {
		if (!(await S.disponivel())) return null;
		const h = R.hoje();
		const hoje = R.lit(h);
		const [ver, condPago, verCusto] = await Promise.all([
			S.condicaoVerTarefas(req), filiais.condicao(req, 'x.FILIAL'), helper.verificarPermissao(PERMISSAO_CUSTO_HORAS, req.userId),
		]);
		const [l] = await consultar(`SELECT ${S.colunasComponentes(hoje, ver)}, IF(${ver}, 1, 0) ver_tarefas
			FROM ${PUB()}.projeto projeto${S.juntar({ hoje, codigo, condPago })} WHERE projeto.ID_PROJETO = ${Number(codigo)}`);
		if (!l) return null;
		const c = S.componentes(l, h);
		const verTarefas = n(l.ver_tarefas) === 1;
		const ABERTA = `((t.TIPO = 'T' AND t.SITUACAO IN ('A', 'E', 'I', 'R')) OR (t.TIPO = 'M' AND t.SITUACAO NOT IN ('C', 'X')))`;
		const [vencidas, [lb]] = await Promise.all([
			verTarefas && (c.tarefas_vencidas || c.marcos_vencidos) ? consultar(`SELECT t.ID id, t.TITULO titulo, t.TIPO tipo, t.SITUACAO situacao,
					DATE_FORMAT(t.FIM_PREVISTO, '%Y-%m-%d') fim_previsto, DATEDIFF(${hoje}, t.FIM_PREVISTO) dias,
					NULLIF(t.RESPONSAVEL_ID, 0) responsavel_codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) responsavel_nome
				FROM ${PUB()}.projeto_tarefa t LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = t.RESPONSAVEL_ID
				WHERE t.PROJETO_ID = ${Number(codigo)} AND ${ABERTA} AND t.FIM_PREVISTO IS NOT NULL AND t.FIM_PREVISTO < ${hoje}
				ORDER BY t.FIM_PREVISTO, t.ID LIMIT 50`) : Promise.resolve(null),
			c.base_numero ? consultar(`SELECT b.ID id, b.NUMERO numero, TRIM(b.DESCRICAO) descricao, DATE_FORMAT(b.DATA_CADASTRO, '%Y-%m-%d') data
				FROM ${PUB()}.projeto_linha_base b WHERE b.PROJETO_ID = ${Number(codigo)} ORDER BY b.NUMERO DESC LIMIT 1`) : Promise.resolve([]),
		]);
		const marcosBase = lb ? await consultar(`SELECT x.TAREFA_ID id, t.TITULO titulo, DATE_FORMAT(x.FIM_PREVISTO, '%Y-%m-%d') base,
				DATE_FORMAT(t.FIM_PREVISTO, '%Y-%m-%d') previsto, DATEDIFF(t.FIM_PREVISTO, x.FIM_PREVISTO) desvio_dias
			FROM ${PUB()}.projeto_linha_base_tarefa x JOIN ${PUB()}.projeto_tarefa t ON t.ID = x.TAREFA_ID
			WHERE x.LINHA_BASE_ID = ${Number(lb.id)} AND x.TIPO = 'M' ORDER BY x.FIM_PREVISTO, x.TAREFA_ID`) : [];
		// Valores em R$ só com a permissão de cada parte; a parte zerada não revela nada
		const verPago = !!podePagar || c.pago === 0;
		const verMao = !!verCusto || (c.mao_prevista === 0 && c.mao_realizada === 0);
		return {
			c, verTarefas,
			saude: S.classificar(c),
			atrasos: {
				tarefas_vencidas: c.tarefas_vencidas, marcos_vencidos: c.marcos_vencidos,
				lista: verTarefas ? (vencidas || []).map((t) => ({
					id: n(t.id), titulo: t.titulo, tipo: t.tipo, situacao: t.situacao, fim_previsto: t.fim_previsto, dias: n(t.dias),
					responsavel: t.responsavel_codigo ? { codigo: n(t.responsavel_codigo), nome: t.responsavel_nome || null } : null,
				})) : null,
			},
			proximo_marco: c.proximo_marco_data ? {
				id: verTarefas ? c.proximo_marco_id : null, titulo: verTarefas ? c.proximo_marco_titulo : null,
				data: c.proximo_marco_data, dias: R.dias(h, c.proximo_marco_data),
			} : null,
			linha_base: lb ? {
				numero: n(lb.numero), descricao: lb.descricao || null, data: lb.data || null, desvio_fim_dias: c.desvio_base,
				marcos: marcosBase.map((m) => ({
					id: verTarefas ? n(m.id) : null, titulo: verTarefas ? m.titulo : null, base: m.base || null, previsto: m.previsto || null,
					desvio_dias: m.desvio_dias === null || m.desvio_dias === undefined ? null : n(m.desvio_dias),
				})),
			} : null,
			financeiro: {
				percentual: c.financeiro,
				custo_estimado: verMao ? c.custo_estimado : null,
				custo_realizado: verPago && verMao ? c.custo_realizado : null,
				custo_planejado: c.custo_planejado || null,
				pago: podePagar ? c.pago : null,
				mao_obra_prevista: verCusto ? c.mao_prevista : null,
				mao_obra_realizada: verCusto ? c.mao_realizada : null,
				ver_custo_mao_obra: !!verCusto,
			},
		};
	} catch (erro) {
		console.error('Painel do projeto: indicadores de saúde indisponíveis:', erro && erro.message);
		return null;
	}
}

module.exports.analise = async function (req, res) {
	try {
		const base = await preparar(req, res);
		if (!base) return;
		const { per, codigo, projeto: p, ctx, usuario } = base;
		const periodos = per ? { atual: per, anterior: per } : undefined;
		const lib = (b) => !ctx[b].bloqueado;
		const podeComissoes = lib('vendas') && (await helper.verificarPermissao(COMISSOES.codigo, req.userId));

		const ctxRetrabalhos = await retrabalhos.contexto(req, base.empresa);
		const consultas = {
			extras: consultar(sqlExtras(codigo, usuario)),
			atividades: consultar(R.sqlAtividades({ codigo, periodos })),
		};
		if (lib('pagar')) {
			consultas.pagar = consultar(R.sqlPagar(ctx.pagar, { codigo, periodos }));
			consultas.seriePagar = consultar(sqlSerie('ct_pagar', ctx.pagar, codigo));
		}
		if (lib('receber')) {
			consultas.receber = consultar(R.sqlReceber(ctx.receber, { codigo, periodos }));
			consultas.serieReceber = consultar(sqlSerie('ct_receb', ctx.receber, codigo));
		}
		if (lib('vendas')) {
			consultas.vendas = consultar(R.sqlVendas(ctx.vendas, { codigo, periodos }));
			consultas.custos = consultar(sqlCustos(ctx.vendas, codigo));
		}
		const modo = podeComissoes ? await modoComissao() : null;
		if (podeComissoes) {
			consultas.comissoes = consultar(sqlComissoes(ctx.vendas, codigo, { modo }));
			consultas.comissoesPgto = consultar(sqlComissoesPgto(ctx.vendas, codigo));
		}
		if (lib('vendas')) consultas.compartilhadas = consultar(sqlNotasCompartilhadas(ctx.vendas, codigo));
		if (lib('ops')) consultas.ops = consultar(R.sqlOps(ctx.ops, { codigo, periodos }));
		if (!ctxRetrabalhos.bloqueado) consultas.retrabalhos = retrabalhos.indicador(ctxRetrabalhos, codigo, { condPagar: lib('pagar') ? ctx.pagar.cond : null });
		const chaves = Object.keys(consultas);
		const r = Object.fromEntries((await Promise.all(Object.values(consultas))).map((v, i) => [chaves[i], v]));
		const um = (k) => (r[k] && r[k][0]) || {};

		const atvLinha = um('atividades');
		const atv = R.numerosAtividades(atvLinha);
		const est = R.estimados(p, atvLinha);
		const pagar = lib('pagar') ? R.numerosTitulo(um('pagar')) : ctx.pagar;
		const receber = lib('receber') ? { ...R.numerosTitulo(um('receber')), so_os_seus: ctx.receber.so_os_seus } : ctx.receber;
		const vendasL = um('vendas');
		const custos = um('custos');
		const vendas = lib('vendas') ? {
			...R.numerosVendas(vendasL), so_os_seus: ctx.vendas.so_os_seus, so_produtos_do_resumo: ctx.vendas.so_produtos_do_resumo,
			custo_pedidos: r2(custos.custo_pedidos), custo_faturado: r2(custos.custo_faturado),
			margem_bruta_faturada: r2(n(vendasL.valor_faturado_nf) - n(custos.custo_faturado)),
			// Notas também ligadas a pedidos de outro projeto: entram inteiras no faturado de cada um
			notas_compartilhadas: n(um('compartilhadas').notas), valor_notas_compartilhadas: r2(um('compartilhadas').valor),
		} : ctx.vendas;
		const ops = lib('ops') ? R.numerosOps(um('ops')) : ctx.ops;
		const atividadesLib = lib('atividades');
		const ambos = lib('pagar') && lib('receber');
		const DEPENDE = 'Depende de Contas a pagar (115.01) e Contas a receber (102.01).';

		// ---- Andamento ----
		const pz = prazo(p);
		const concluidoAtividades = atividadesLib && atv.total ? pct(atv.concluidas, atv.total) : null;
		const ind = await indicadoresDoProjeto(req, codigo, { podePagar: lib('pagar') });
		// Etapa 6: físico das tarefas (ponderado pelas horas; sem tarefas, das atividades); sem as tabelas, o de antes
		const fisico = ind ? ind.c.fisico : concluidoAtividades;
		const andamento = {
			prazo: pz,
			atividades: atividadesLib ? { ...atv, percentual_concluido: concluidoAtividades } : ctx.atividades,
			saude: ind ? ind.saude : null,
			avanco: {
				fisico, base: ind ? ind.c.fisico_base : (concluidoAtividades !== null ? 'atividades' : null), tempo: pz.percentual,
				financeiro: ind ? ind.c.financeiro : null,
				abaixo_do_previsto: fisico !== null && pz.percentual !== null && pz.situacao !== 'concluido' && fisico < pz.percentual,
				diferenca: fisico !== null && pz.percentual !== null ? Math.round((fisico - pz.percentual) * 10) / 10 : null,
			},
			atrasos: ind ? ind.atrasos : null,
			proximo_marco: ind ? ind.proximo_marco : null,
			linha_base: ind ? ind.linha_base : null,
			financeiro: ind ? ind.financeiro : null,
			tarefas_visiveis: ind ? ind.verTarefas : false,
			limites: { atencao: S.LIMITE_ATENCAO, atraso: S.LIMITE_ATRASO },
			esforco: {
				estimado: p.esforco_estimado, real: p.esforco_real,
				diferenca: p.esforco_estimado === null || p.esforco_real === null ? null : r2(n(p.esforco_real) - n(p.esforco_estimado)),
				percentual: p.esforco_real === null ? null : pct(n(p.esforco_real), n(p.esforco_estimado)),
			},
			ops,
			// Horas apontadas (etapa 3): calculadas dos lançamentos, sem gravar em ESFOR_REAL; custo só com 1046.04
			horas: await horasDoProjeto(req, codigo),
			a_faturar: lib('vendas') ? { quantidade: vendas.nao_faturados, valor: vendas.valor_nao_faturados, orcamentos_em_aberto: vendas.em_aberto, valor_orcamentos_em_aberto: vendas.valor_em_aberto } : ctx.vendas,
		};

		// ---- Resultado ----
		const recebido = lib('receber') ? receber.pago : null;
		const pago = lib('pagar') ? pagar.pago : null;
		const recEst = est.receita.valor;
		const custoEst = est.custo.valor;
		const margem = (valor, baseReceita) => ({ valor: r2(valor), percentual: baseReceita > 0 ? pct(valor, baseReceita) : null });
		const resultado = {
			receita: {
				estimada: est.receita, percentual_planejado: est.receita_percentual,
				vendida: lib('vendas') ? vendas.valor_vendido : null, faturada: lib('vendas') ? vendas.valor_faturado_nf : null,
				recebida: recebido, a_receber: lib('receber') ? receber.aberto : null,
				percentual_recebido: recEst && recebido !== null ? pct(recebido, recEst) : null,
			},
			custo: {
				estimado: est.custo, informado: p.custo_real, pago, a_pagar: lib('pagar') ? pagar.aberto : null,
				percentual_consumido: custoEst && pago !== null ? pct(pago, custoEst) : null,
				estouro: custoEst && pago !== null && pago > custoEst ? r2(pago - custoEst) : 0,
			},
			mao_de_obra: andamento.horas ? andamento.horas.custo : null,
			margem: {
				prevista: recEst && custoEst ? margem(recEst - custoEst, recEst) : { valor: null, percentual: null, motivo: 'Sem receita ou custo estimado no planejamento nem nas atividades.' },
				realizada: ambos ? margem(recebido - pago, recebido) : { valor: null, percentual: null, motivo: DEPENDE },
				projetada: ambos ? margem((recebido + receber.aberto) - (pago + pagar.aberto), recebido + receber.aberto) : { valor: null, percentual: null, motivo: DEPENDE },
			},
			saldo: ambos ? r2(recebido - pago) : null,
			receber, pagar, vendas,
			comissoes: !lib('vendas') ? ctx.vendas : !podeComissoes ? R.bloqueado(COMISSOES) : {
				modo, vendedores: n(um('comissoes').vendedores), documentos: n(um('comissoes').documentos),
				...(modo === 'pedido' ? { pedidos: n(um('comissoes').pedidos) } : { notas: n(um('comissoes').notas) }),
				base: r2(um('comissoes').base), valor: r2(um('comissoes').comissao),
				pagamento: {
					gerada: r2(um('comissoesPgto').gerada), paga: r2(um('comissoesPgto').paga),
					liberada: r2(um('comissoesPgto').liberada), liberada_a_pagar: r2(um('comissoesPgto').liberada_a_pagar),
				},
				notas_compartilhadas: n(um('compartilhadas').notas),
			},
		};
		// Retrabalhos dos pedidos do projeto: custo fora do pago e das margens acima; a margem com ele vai à parte
		// (sem descontar de novo a despesa já paga neste projeto). null na base sem as tabelas dos retrabalhos.
		const ret = ctxRetrabalhos.bloqueado ? ctxRetrabalhos : r.retrabalhos;
		resultado.retrabalhos = !ret || ret.bloqueado ? ret || null : {
			...ret,
			percentual_vendido: lib('vendas') ? pct(ret.custo.total, vendas.valor_vendido) : null,
			margem_com_retrabalho: ambos ? margem(recebido - pago - (ret.custo.total - ret.despesas_no_pago), recebido) : { valor: null, percentual: null, motivo: DEPENDE },
		};

		// ---- No período (opcional) ----
		let noPeriodo = null;
		if (per) {
			const rp = um('receber');
			const pp = um('pagar');
			noPeriodo = {
				inicio: per.ini, fim: per.fim,
				recebido: lib('receber') ? r2(rp.pago_p) : null, titulos_recebidos: lib('receber') ? n(rp.titulos_pagos_p) : null, a_receber_vencendo: lib('receber') ? r2(rp.vence_p) : null,
				pago: lib('pagar') ? r2(pp.pago_p) : null, titulos_pagos: lib('pagar') ? n(pp.titulos_pagos_p) : null, a_pagar_vencendo: lib('pagar') ? r2(pp.vence_p) : null,
				saldo: ambos ? r2(n(rp.pago_p) - n(pp.pago_p)) : null,
				faturado_nf: lib('vendas') ? r2(vendasL.valor_faturado_nf_p) : null,
				lancados: lib('vendas') ? n(vendasL.lancados_p) : null, valor_lancado: lib('vendas') ? r2(vendasL.valor_lancados_p) : null,
				atividades_concluidas: atividadesLib ? n(atvLinha.concluidas_p) : null,
				ops_iniciadas: lib('ops') ? n(um('ops').iniciadas_p) : null, ops_encerradas: lib('ops') ? n(um('ops').encerradas_p) : null,
			};
		}

		const bloqueios = Object.fromEntries(['pagar', 'receber', 'vendas', 'ops', 'atividades'].filter((b) => !lib(b)).map((b) => [b, ctx[b]]));
		if (lib('vendas') && !podeComissoes) bloqueios.comissoes = R.bloqueado(COMISSOES);
		if (ctxRetrabalhos.bloqueado) bloqueios.retrabalhos = ctxRetrabalhos;
		res.json({
			projeto: faixa(p, um('extras')),
			periodo: per ? { inicio: per.ini, fim: per.fim } : null,
			empresa: base.empresa || null,
			andamento,
			resultado,
			no_periodo: noPeriodo,
			series: series(p, lib('receber') ? r.serieReceber : null, lib('pagar') ? r.seriePagar : null),
			previsto_realizado: {
				receita: { estimada: recEst, vendida: resultado.receita.vendida, faturada: resultado.receita.faturada, recebida: recebido },
				custo: { estimado: custoEst, pago, a_pagar: resultado.custo.a_pagar },
			},
			atividades_com_valores: atividadesLib && (n(atvLinha.custo_estimado) > 0 || n(atvLinha.receita_estimada) > 0),
			permissoes: { pagar: lib('pagar'), receber: lib('receber'), vendas: lib('vendas'), ops: lib('ops'), atividades: atividadesLib, comissoes: podeComissoes, retrabalhos: !ctxRetrabalhos.bloqueado },
			bloqueios,
		});
	} catch (erro) {
		console.error('Erro ao montar a análise do projeto:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao carregar a análise do projeto.' });
	}
};

// ---------- Seções ----------
const paginacao = (q) => {
	const limit = q.limit === undefined || q.limit === '' ? 20 : parseInt(q.limit, 10);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	return { limit: limit === -1 ? -1 : Math.min(Math.max(limit || 20, 1), 1000), offset, sql: limit === -1 ? '' : ` LIMIT ${Math.min(Math.max(limit || 20, 1), 1000)} OFFSET ${offset}` };
};
const negar = (res, bloco) => res.status(403).json({ ...bloco, message: bloco.mensagem });
const dataSql = (coluna, apelido) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL) ${apelido}`;
// HISTORICO é BLOB gravado em latin1 pelo desktop (como em contas_receber.js textoHistorico)
const historico = (v) => (v === null || v === undefined ? null : (Buffer.isBuffer(v) ? v.toString('latin1') : String(v)).trim() || null);
const lista = (pg, total, itens, extra = {}) => ({ total: n(total), limit: pg.limit, offset: pg.offset, itens, ...extra });

/** Títulos do projeto (recebimentos ou pagamentos), abertos primeiro (pelo vencimento) e depois os pagos (mais recentes). */
async function titulos(tipo, base, q, { semAtividade = false } = {}) {
	const receber = tipo === 'receber';
	const bloco = base.ctx[receber ? 'receber' : 'pagar'];
	const pg = paginacao(q);
	const VENC = `(${ABERTO} AND x.VENCIMENTO > '1900-01-01' AND x.VENCIMENTO < ${R.lit(R.hoje())})`;
	let where = `x.ID_PROJETO = ${base.codigo} AND IFNULL(x.AGRUP_DESTINO, 0) = 0${bloco.cond}`;
	if (semAtividade) where += ' AND IFNULL(x.ID_ATIVIDADE, 0) = 0';
	if (n(q.atividade) > 0) where += ` AND x.ID_ATIVIDADE = ${n(q.atividade)}`;
	const sit = String(q.situacao || '');
	if (sit === 'aberto') where += ` AND ${ABERTO}`;
	else if (sit === 'vencido') where += ` AND ${VENC}`;
	else if (sit === 'pago') where += ` AND ${PAGO}`;
	// Período: pagos no período (data do pagamento) e em aberto com vencimento no período
	if (base.per) where += ` AND IF(${PAGO}, x.DATA_PGTO, x.VENCIMENTO) BETWEEN ${R.lit(base.per.ini)} AND ${R.lit(base.per.fim)}`;
	const tabela = `${FIN()}.${receber ? 'ct_receb' : 'ct_pagar'}`;
	const pessoa = receber
		? `LEFT JOIN ${PUB()}.cad_clie pe ON pe.CODIGO = x.CLIENTE`
		: `LEFT JOIN ${PUB()}.cad_forn pe ON pe.CODIGO = x.FORNECEDOR`;
	const nomes = receber
		? 'x.CLIENTE pessoa_codigo, TRIM(pe.NOME) pessoa_nome, NULLIF(TRIM(pe.APELIDO), \'\') pessoa_fantasia'
		: 'x.FORNECEDOR pessoa_codigo, TRIM(pe.RAZAO_SOCIAL) pessoa_nome, NULLIF(TRIM(pe.NOME_FANTASIA), \'\') pessoa_fantasia';
	const [t, itens] = await Promise.all([
		consultar(`SELECT COUNT(*) total, COALESCE(SUM(x.VALOR), 0) valor, COALESCE(SUM(IF(${PAGO}, x.VALOR_PAGO, 0)), 0) pago,
			COALESCE(SUM(IF(${PAGO}, 0, x.VALOR)), 0) aberto, COALESCE(SUM(IF(${VENC}, x.VALOR, 0)), 0) vencido FROM ${tabela} x WHERE ${where}`), // baixas-somente-leitura
		consultar(`SELECT x.CODIGO codigo, x.FILIAL empresa, TRIM(x.DOCUMENTO) documento, x.PARCELA parcela, TRIM(x.HISTORICO) historico, ${nomes},
				NULLIF(x.ID_ATIVIDADE, 0) atividade_codigo, TRIM(a.DESCRICAO) atividade,
				${dataSql('x.VENCIMENTO', 'vencimento')}, ${dataSql('x.DATA_PGTO', 'data_pagamento')}, ${dataSql('x.DATA_LANCAMENTO', 'data_lancamento')},
				x.VALOR valor, IF(${PAGO}, x.VALOR_PAGO, 0) valor_pago, IFNULL(x.DESCONTO, 0) desconto, ${R.ACRESCIMOS(receber)} acrescimos,
				IF(${PAGO}, 'pago', IF(${VENC}, 'vencido', 'aberto')) situacao
			FROM ${tabela} x ${pessoa}
			LEFT JOIN ${PUB()}.projeto_atividades a ON a.ID_ATIVIDADE = x.ID_ATIVIDADE AND x.ID_ATIVIDADE > 0
			WHERE ${where}
			ORDER BY (${PAGO}) ASC, IF(${PAGO}, '9999-12-31', x.VENCIMENTO) ASC, x.DATA_PGTO DESC, x.CODIGO DESC${pg.sql}`), // baixas-somente-leitura
	]);
	const tot = t[0] || {};
	return lista(pg, tot.total, itens.map((l) => ({
		...l, historico: historico(l.historico), valor: r2(l.valor), valor_pago: r2(l.valor_pago), desconto: r2(l.desconto), acrescimos: r2(l.acrescimos),
		pessoa: l.pessoa_codigo > 0 ? { codigo: n(l.pessoa_codigo), nome: l.pessoa_nome || null, fantasia: l.pessoa_fantasia || null } : null,
	})).map(({ pessoa_codigo, pessoa_nome, pessoa_fantasia, ...l }) => l), {
		totais: { valor: r2(tot.valor), pago: r2(tot.pago), aberto: r2(tot.aberto), vencido: r2(tot.vencido) },
		...(receber ? { so_os_seus: !!bloco.so_os_seus } : {}),
	});
}

/** Orçamentos e pedidos do projeto com o faturamento pelas notas e o custo (pedido e nota). */
async function orcamentosPedidos(base, q) {
	const bloco = base.ctx.vendas;
	const pg = paginacao(q);
	const cod = base.codigo;
	let where = `${doProjeto(cod)}${bloco.cond}`;
	const grupo = String(q.situacao || '');
	if (GRUPOS_VENDA[grupo]) where += ` AND ${GRUPOS_VENDA[grupo]}`;
	else where += ` AND ${R.VALIDO}`; // padrão: sem os cancelados (contados à parte)
	if (base.per) where += ` AND DATE(c.DATA_CADASTRO) BETWEEN ${R.lit(base.per.ini)} AND ${R.lit(base.per.fim)}`;
	const NOTAS = `FROM ${PRI()}.pedidos_nf pn JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = pn.NF AND ${R.NOTA_VENDA()} WHERE pn.PEDIDO = c.CODIGO AND pn.COMP_VEND = 'V'`;
	const [t, itens] = await Promise.all([
		consultar(`SELECT COUNT(*) total, COALESCE(SUM(c.TOTAL_GERAL), 0) valor FROM ${PRI()}.cad_orca c WHERE ${where}`),
		consultar(`SELECT c.CODIGO numero, c.TIPO tipo, c.SITUACAO situacao, c.FILIAL empresa, ${dataSql('c.DATA_CADASTRO', 'data')}, c.TOTAL_GERAL valor,
				c.CLIENTE cliente_codigo, TRIM(cl.NOME) cliente_nome, NULLIF(TRIM(cl.APELIDO), '') cliente_fantasia,
				NULLIF(c.VENDEDOR, 0) vendedor_codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor_nome,
				IF(c.ID_PROJETO = ${cod}, 'projeto', 'projeto_servico') vinculo,
				(SELECT COALESCE(SUM(po.CUSTO_MEDIO * po.QUANTIDADE), 0) FROM ${PRI()}.pro_orca po WHERE po.ORCAMENTO = c.CODIGO) custo,
				(SELECT GROUP_CONCAT(CONCAT(nf.NUMERO_NF, '-', nf.SERIE) ORDER BY nf.DATA_EMISSAO SEPARATOR ', ') ${NOTAS}) notas,
				(SELECT COALESCE(SUM(nf.TOTAL_NF), 0) ${NOTAS}) valor_faturado,
				(SELECT DATE_FORMAT(MAX(nf.DATA_EMISSAO), '%Y-%m-%d') ${NOTAS}) data_faturamento,
				(SELECT COALESCE(SUM(mp.CUSTO_MEDIO * mp.QUANTIDADE), 0) FROM ${PRI()}.pedidos_nf pn JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = pn.NF AND ${R.NOTA_VENDA()}
					JOIN ${PRI()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND IFNULL(mp.CANCELADA, 'N') <> 'S'
					WHERE pn.PEDIDO = c.CODIGO AND pn.COMP_VEND = 'V') custo_faturado
			FROM ${PRI()}.cad_orca c
			LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
			LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.VENDEDOR
			WHERE ${where} ORDER BY c.DATA_CADASTRO DESC, c.CODIGO DESC${pg.sql}`),
	]);
	return lista(pg, t[0] && t[0].total, itens.map((l) => ({
		numero: n(l.numero), tipo: n(l.tipo), tipo_nome: tipoVenda(l.tipo, l.situacao), situacao: l.situacao, situacao_nome: SITUACOES_VENDA[l.situacao] || l.situacao,
		empresa: n(l.empresa), data: l.data, valor: r2(l.valor), vinculo: l.vinculo,
		cliente: l.cliente_codigo > 0 ? { codigo: n(l.cliente_codigo), nome: l.cliente_nome || null, fantasia: l.cliente_fantasia || null } : null,
		vendedor: l.vendedor_codigo ? { codigo: n(l.vendedor_codigo), nome: l.vendedor_nome || null } : null,
		custo: r2(l.custo), notas: l.notas || null, valor_faturado: r2(l.valor_faturado), data_faturamento: l.data_faturamento || null,
		custo_faturado: r2(l.custo_faturado),
		diferenca: n(l.valor_faturado) > 0 ? r2(n(l.valor) - n(l.valor_faturado)) : null,
	})), { totais: { valor: r2(t[0] && t[0].valor) }, so_os_seus: !!bloco.so_os_seus });
}

/** Ordens de produção do projeto (pelos pedidos de origem em ped_prod), com o andamento das operações. */
async function ordensProducao(base, q) {
	const pg = paginacao(q);
	let where = `1 = 1${base.ctx.ops.cond}`;
	const sit = String(q.situacao || '');
	const ATRASADA = `p.SITUACAO = 'A' AND p.PREVISAO > '1900-01-01' AND DATE(p.PREVISAO) < ${R.lit(R.hoje())}`;
	if (sit === 'abertas') where += " AND p.SITUACAO = 'A'";
	else if (sit === 'encerradas') where += " AND p.SITUACAO = 'E'";
	else if (sit === 'atrasadas') where += ` AND ${ATRASADA}`;
	if (base.per) where += ` AND DATE(p.INICIO) BETWEEN ${R.lit(base.per.ini)} AND ${R.lit(base.per.fim)}`;
	const FROM = `FROM (SELECT DISTINCT pp.PRODUCAO FROM ${PRO()}.ped_prod pp JOIN ${R.pedidoProjeto(base.codigo)} vp ON vp.orc = pp.PEDIDO) op
		JOIN ${PRO()}.producoes p ON p.CODIGO = op.PRODUCAO`;
	const [t, itens] = await Promise.all([
		consultar(`SELECT COUNT(*) total ${FROM} WHERE ${where}`),
		consultar(`SELECT p.CODIGO op, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto_codigo, TRIM(pr.DESCRICAO) produto, p.QUANTIDADE quantidade,
				${dataSql('p.INICIO', 'inicio')}, ${dataSql('p.PREVISAO', 'previsao')}, ${dataSql('p.TERMINO', 'termino')}, p.SITUACAO situacao, p.FILIAL empresa,
				IF(${ATRASADA}, 'S', 'N') atrasada,
				(SELECT COUNT(*) FROM ${PRO()}.operacao_producao o WHERE o.PRODUCAO = p.CODIGO) operacoes,
				(SELECT COUNT(*) FROM ${PRO()}.operacao_producao o WHERE o.PRODUCAO = p.CODIGO AND (p.SITUACAO = 'E' OR UPPER(TRIM(o.SITUACAO)) IN ('FINALIZADA', 'FINALIZADO'))) operacoes_finalizadas,
				(SELECT GROUP_CONCAT(DISTINCT pp2.PEDIDO ORDER BY pp2.PEDIDO SEPARATOR ', ') FROM ${PRO()}.ped_prod pp2 WHERE pp2.PRODUCAO = p.CODIGO) pedidos
			${FROM} LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO
			WHERE ${where} ORDER BY p.SITUACAO = 'E', p.PREVISAO, p.CODIGO DESC${pg.sql}`),
	]);
	return lista(pg, t[0] && t[0].total, itens.map((l) => ({
		...l, quantidade: Number(l.quantidade) || 0, atrasada: l.atrasada === 'S', situacao_nome: l.situacao === 'E' ? 'Encerrada' : 'Aberta',
		operacoes: n(l.operacoes), operacoes_finalizadas: n(l.operacoes_finalizadas), percentual_operacoes: pct(n(l.operacoes_finalizadas), n(l.operacoes)),
	})));
}

/** Atividades com previsto (custo/receita estimados) e realizado (entrada/saída pelos títulos da atividade). */
async function atividadesDoProjeto(base, q) {
	const pg = paginacao(q);
	const cod = base.codigo;
	const ctx = base.ctx;
	const h = R.lit(R.hoje());
	const FIM = R.preenchida('a.DATA_FIM_REAL');
	const VENCIDA = `(NOT ${FIM} AND ${R.preenchida('a.DATA_FIM_ESTIMADO')} AND a.DATA_FIM_ESTIMADO < ${h})`;
	const somaTit = (tabela, bloco) => `SELECT x.ID_ATIVIDADE atv, COALESCE(SUM(IF(${PAGO}, x.VALOR_PAGO, 0)), 0) realizado, COALESCE(SUM(IF(${PAGO}, 0, x.VALOR)), 0) aberto
		FROM ${FIN()}.${tabela} x WHERE x.ID_PROJETO = ${cod} AND x.ID_ATIVIDADE > 0 AND IFNULL(x.AGRUP_DESTINO, 0) = 0${bloco.cond} GROUP BY x.ID_ATIVIDADE`; // baixas-somente-leitura
	const rec = !ctx.receber.bloqueado;
	const pag = !ctx.pagar.bloqueado;
	const [t, itens] = await Promise.all([
		consultar(`SELECT COUNT(*) total FROM ${PUB()}.projeto_atividades a WHERE a.LIG_ID_PROJETO = ${cod}`),
		consultar(`SELECT a.ID_ATIVIDADE codigo, TRIM(a.DESCRICAO) descricao, TRIM(tp.DESCRICAO) tipo,
				${dataSql('a.DATA_INICIO_ESTIMADO', 'inicio_estimado')}, ${dataSql('a.DATA_FIM_ESTIMADO', 'fim_estimado')},
				${dataSql('a.DATA_INICIO_REAL', 'inicio_real')}, ${dataSql('a.DATA_FIM_REAL', 'fim_real')},
				IF(${VENCIDA}, 'S', 'N') vencida, IF(${VENCIDA}, DATEDIFF(${h}, a.DATA_FIM_ESTIMADO), 0) dias_atraso,
				a.CUSTO_ESTIMADO custo_estimado, a.RECEBIMENTO_ESTIMADO receita_estimada, a.CUSTO_REAL custo_real, a.RECEBIMENTO_REAL receita_real
				${rec ? ', COALESCE(r.realizado, 0) entrada, COALESCE(r.aberto, 0) a_receber' : ''}${pag ? ', COALESCE(g.realizado, 0) saida, COALESCE(g.aberto, 0) a_pagar' : ''}
			FROM ${PUB()}.projeto_atividades a
			LEFT JOIN ${PUB()}.projeto_cadatividade tp ON tp.ID_CADATIVIDADE = a.LIG_ID_CADATIVIDADE
			${rec ? `LEFT JOIN (${somaTit('ct_receb', ctx.receber)}) r ON r.atv = a.ID_ATIVIDADE` : ''}
			${pag ? `LEFT JOIN (${somaTit('ct_pagar', ctx.pagar)}) g ON g.atv = a.ID_ATIVIDADE` : ''}
			WHERE a.LIG_ID_PROJETO = ${cod}
			ORDER BY ${FIM}, ${VENCIDA} DESC, a.DATA_FIM_ESTIMADO IS NULL, a.DATA_FIM_ESTIMADO, a.ID_ATIVIDADE${pg.sql}`),
	]);
	const v = (x) => (x === null || x === undefined ? null : r2(x));
	return lista(pg, t[0] && t[0].total, itens.map((l) => ({
		codigo: n(l.codigo), descricao: l.descricao, tipo: l.tipo || null,
		prazos: { inicio_estimado: l.inicio_estimado, fim_estimado: l.fim_estimado, inicio_real: l.inicio_real, fim_real: l.fim_real },
		andamento: l.fim_real ? 'concluida' : l.inicio_real ? 'em_andamento' : 'nao_iniciada',
		vencida: l.vencida === 'S', dias_atraso: n(l.dias_atraso),
		previsto: { custo: v(l.custo_estimado), receita: v(l.receita_estimada) }, informado: { custo: v(l.custo_real), receita: v(l.receita_real) },
		entrada: rec ? r2(l.entrada) : null, a_receber: rec ? r2(l.a_receber) : null,
		saida: pag ? r2(l.saida) : null, a_pagar: pag ? r2(l.a_pagar) : null,
		saldo: rec && pag ? r2(n(l.entrada) - n(l.saida)) : null,
	})), { bloqueios: Object.fromEntries([['receber', ctx.receber], ['pagar', ctx.pagar]].filter(([, b]) => b.bloqueado)) });
}

/** Vendas por vendedor (vendidos = AI/AP/FI/FP/BM) e, com 365.01, as comissões geradas por vendedor. */
async function vendasPorVendedor(req, base, q) {
	const bloco = base.ctx.vendas;
	const cod = base.codigo;
	const pg = paginacao(q);
	const podeComissoes = await helper.verificarPermissao(COMISSOES.codigo, req.userId);
	const periodoSql = base.per ? ` AND DATE(c.DATA_CADASTRO) BETWEEN ${R.lit(base.per.ini)} AND ${R.lit(base.per.fim)}` : '';
	const nome = (col) => `(SELECT COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = ${col})`;
	const modo = podeComissoes ? await modoComissao() : null;
	const [vendas, comissoes, pagamentos] = await Promise.all([
		consultar(`SELECT c.VENDEDOR codigo, ${nome('c.VENDEDOR')} nome, COUNT(*) pedidos, COALESCE(SUM(c.TOTAL_GERAL), 0) valor_vendido,
				SUM(${R.FATURADO}) faturados, COALESCE(SUM(IF(${R.FATURADO}, c.TOTAL_GERAL, 0)), 0) valor_faturados,
				COALESCE(SUM(IF(c.SITUACAO IN ('AI', 'AP'), c.TOTAL_GERAL, 0)), 0) valor_a_faturar
			FROM ${PRI()}.cad_orca c WHERE ${doProjeto(cod)} AND ${R.VENDIDO}${bloco.cond}${periodoSql} GROUP BY c.VENDEDOR`),
		// Comissão gerada conforme COMIS_ORC (pedido: período pelo cadastro do pedido; faturamento: pela emissão da nota)
		podeComissoes ? consultar(sqlComissoes(bloco, cod, { modo, porVendedor: true, per: base.per })) : Promise.resolve([]),
		podeComissoes ? consultar(sqlComissoesPgto(bloco, cod, { porVendedor: true, per: base.per })) : Promise.resolve([]),
	]);
	const nomes = await (async () => {
		const cods = [...new Set([...comissoes, ...pagamentos].map((l) => n(l.codigo)).filter((c) => c > 0))];
		if (!cods.length) return {};
		const linhas = await consultar(`SELECT v.CODIGO codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) nome FROM ${PUB()}.cad_vend v WHERE v.CODIGO IN (${cods.join(',')})`);
		return Object.fromEntries(linhas.map((l) => [n(l.codigo), l.nome]));
	})();
	const mapa = new Map();
	const de = (codigo, nomeV) => mapa.get(n(codigo)) || mapa.set(n(codigo), {
		vendedor: n(codigo) > 0 ? { codigo: n(codigo), nome: nomeV || null } : null, pedidos: 0, valor_vendido: 0, faturados: 0, valor_faturados: 0, valor_a_faturar: 0,
		...(podeComissoes ? { base_comissao: 0, comissao: 0, comissao_paga: 0, comissao_liberada: 0 } : {}),
	}).get(n(codigo));
	for (const l of vendas) Object.assign(de(l.codigo, l.nome), { pedidos: n(l.pedidos), valor_vendido: r2(l.valor_vendido), faturados: n(l.faturados), valor_faturados: r2(l.valor_faturados), valor_a_faturar: r2(l.valor_a_faturar) });
	for (const l of comissoes) Object.assign(de(l.codigo, nomes[n(l.codigo)]), { base_comissao: r2(l.base), comissao: r2(l.comissao) });
	for (const l of pagamentos) Object.assign(de(l.codigo, nomes[n(l.codigo)]), { comissao_paga: r2(l.paga), comissao_liberada: r2(l.liberada) });
	const todos = [...mapa.values()].sort((a, b) => b.valor_vendido - a.valor_vendido || (b.comissao || 0) - (a.comissao || 0));
	const itens = pg.limit === -1 ? todos : todos.slice(pg.offset, pg.offset + pg.limit);
	return lista(pg, todos.length, itens, {
		totais: {
			pedidos: todos.reduce((s, i) => s + i.pedidos, 0), valor_vendido: r2(todos.reduce((s, i) => s + i.valor_vendido, 0)),
			...(podeComissoes ? Object.fromEntries(['comissao', 'base_comissao', 'comissao_paga', 'comissao_liberada'].map((k) => [k, r2(todos.reduce((s, i) => s + i[k], 0))])) : {}),
		},
		comissoes: podeComissoes ? { liberado: true, modo } : R.bloqueado(COMISSOES),
		so_os_seus: !!bloco.so_os_seus,
	});
}

/** Equipe e interessados: responsável, interessados (contatos), cliente, clientes vinculados e cidades. */
async function equipe(base) {
	const p = base.projeto;
	const [ex = {}] = await consultar(sqlExtras(base.codigo, base.usuario));
	const f = faixa(p, ex);
	return {
		responsavel: f.responsavel, cliente: f.cliente, papel: f.papel,
		interessados: p.interessados || [], clientes_vinculados: p.clientes_vinculados || [], cidades: p.cidades || [],
	};
}

const FOLHA = (t) => `${t}.TIPO = 'T' AND ${t}.SITUACAO <> 'X' AND NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa f WHERE f.PAI_ID = ${t}.ID)`;

/**
 * Burndown (etapa 6, decisão 7): horas que faltam por dia (previstas das tarefas sem subtarefas − apontadas até o dia,
 * pela data dos apontamentos, sem as rejeitadas) com a linha ideal do início ao fim estimado; sem horas previstas,
 * tarefas abertas por dia (pela data de conclusão). Calculado na hora.
 */
async function burndown(base) {
	const p = base.projeto;
	const h = R.hoje();
	const dt = S._interno.dataTexto;
	if (!(await S.disponivel())) return { ...S.montarBurndown({ modo: 'tarefas', hoje: h, total: 0 }), tarefas: 0 };
	const cod = Number(base.codigo);
	const [t = {}] = await consultar(`SELECT COALESCE(SUM(IF(${FOLHA('t')}, COALESCE(t.HORAS_PREVISTAS, 0), 0)), 0) horas,
			COALESCE(SUM(${FOLHA('t')}), 0) tarefas, DATE_FORMAT(MIN(t.INICIO_PREVISTO), '%Y-%m-%d') ini, DATE_FORMAT(MAX(t.FIM_PREVISTO), '%Y-%m-%d') fim
		FROM ${PUB()}.projeto_tarefa t WHERE t.PROJETO_ID = ${cod} AND t.SITUACAO <> 'X'`);
	const horas = Number(t.horas) || 0;
	const modo = horas > 0 ? 'horas' : 'tarefas';
	const consumo = modo === 'horas'
		? await consultar(`SELECT DATE_FORMAT(a.DATA, '%Y-%m-%d') data, SUM(a.MINUTOS) / 60 valor FROM ${PUB()}.projeto_apontamento a
			WHERE a.PROJETO_ID = ${cod} AND a.SITUACAO <> 'R' GROUP BY a.DATA`)
		: await consultar(`SELECT DATE_FORMAT(t.FIM_REAL, '%Y-%m-%d') data, COUNT(*) valor FROM ${PUB()}.projeto_tarefa t
			WHERE t.PROJETO_ID = ${cod} AND ${FOLHA('t')} AND t.SITUACAO = 'C' AND t.FIM_REAL IS NOT NULL GROUP BY t.FIM_REAL`);
	// Início: o do projeto (real ou estimado), recuado para a primeira tarefa ou o primeiro lançamento anterior a ele
	const inicio = [dt(p.data_inicio_real) || dt(p.data_inicio_estimado), dt(t.ini), ...consumo.map((x) => dt(x.data))].filter(Boolean).sort()[0] || null;
	const fim = dt(p.data_fim_estimado) || dt(t.fim);
	return { ...S.montarBurndown({ modo, inicio, fim, hoje: h, total: modo === 'horas' ? horas : n(t.tarefas), consumo }), tarefas: n(t.tarefas) };
}

/**
 * Horas por tarefa principal (etapa 6, decisão 9): tarefas raiz (não canceladas, ou canceladas com horas) com as horas
 * previstas × apontadas dela e das subtarefas (no período, quando houver); custo só com 1046.04; o título só para quem
 * vê as tarefas do projeto. As horas lançadas direto no projeto/atividade vêm em `horas_fora_das_tarefas`.
 */
async function horasPorTarefa(req, base) {
	const cod = Number(base.codigo);
	const per = base.per;
	const [verSql, verCusto] = await Promise.all([S.condicaoVerTarefas(req), helper.verificarPermissao(PERMISSAO_CUSTO_HORAS, req.userId)]);
	const noPeriodo = per ? ` AND a.DATA BETWEEN ${R.lit(per.ini)} AND ${R.lit(per.fim)}` : '';
	const [[ver = {}], raizes, horas, [fora = {}]] = await Promise.all([
		consultar(`SELECT IF(${verSql}, 1, 0) ok FROM ${PUB()}.projeto projeto WHERE projeto.ID_PROJETO = ${cod}`),
		consultar(`SELECT t.ID id, t.TITULO titulo, t.SITUACAO situacao, t.HORAS_PREVISTAS horas_previstas, t.PERCENTUAL percentual,
				DATE_FORMAT(t.FIM_PREVISTO, '%Y-%m-%d') fim_previsto
			FROM ${PUB()}.projeto_tarefa t WHERE t.PROJETO_ID = ${cod} AND t.PAI_ID IS NULL AND t.TIPO = 'T' ORDER BY t.ORDEM, t.ID`),
		consultar(`SELECT COALESCE(t3.ID, t2.ID, t1.ID) raiz, SUM(a.MINUTOS) minutos, SUM(ROUND(a.MINUTOS / 60 * a.CUSTO_HORA, 2)) custo,
				SUM(IF(a.CUSTO_HORA IS NULL, a.MINUTOS, 0)) sem_custo
			FROM ${PUB()}.projeto_apontamento a JOIN ${PUB()}.projeto_tarefa t1 ON t1.ID = a.TAREFA_ID
			LEFT JOIN ${PUB()}.projeto_tarefa t2 ON t2.ID = t1.PAI_ID LEFT JOIN ${PUB()}.projeto_tarefa t3 ON t3.ID = t2.PAI_ID
			WHERE a.PROJETO_ID = ${cod} AND a.SITUACAO <> 'R'${noPeriodo} GROUP BY raiz`),
		consultar(`SELECT COALESCE(SUM(a.MINUTOS), 0) minutos, COALESCE(SUM(ROUND(a.MINUTOS / 60 * a.CUSTO_HORA, 2)), 0) custo
			FROM ${PUB()}.projeto_apontamento a WHERE a.PROJETO_ID = ${cod} AND a.SITUACAO <> 'R' AND a.TAREFA_ID IS NULL${noPeriodo}`),
	]);
	const verTarefas = n(ver.ok) === 1;
	const porRaiz = new Map(horas.map((l) => [n(l.raiz), l]));
	const itens = raizes.filter((t) => t.situacao !== 'X' || porRaiz.has(n(t.id))).map((t) => {
		const a = porRaiz.get(n(t.id)) || {};
		const apontadas = r2(n(a.minutos) / 60);
		const previstas = t.horas_previstas === null || t.horas_previstas === undefined ? null : r2(t.horas_previstas);
		return {
			tarefa_id: n(t.id), titulo: verTarefas ? t.titulo : null, situacao: t.situacao, fim_previsto: t.fim_previsto || null,
			percentual: Number(t.percentual) || 0, horas_previstas: previstas, horas_apontadas: apontadas,
			percentual_horas: previstas > 0 ? pct(apontadas, previstas) : null,
			acima_do_previsto: previstas > 0 && n(a.minutos) * 100 > Math.round(previstas * 100) * 60,
			...(verCusto ? { custo: r2(a.custo), horas_sem_custo: r2(n(a.sem_custo) / 60) } : {}),
		};
	});
	return {
		por_tarefa: itens,
		horas_fora_das_tarefas: { horas: r2(n(fora.minutos) / 60), ...(verCusto ? { custo: r2(fora.custo) } : {}) },
		tarefas_visiveis: verTarefas,
	};
}

/** GET /projeto/:id/analise/:secao */
module.exports.secao = async function (req, res) {
	try {
		const secao = String(req.params.secao || '');
		if (!SECOES.includes(secao)) return res.status(404).json({ message: `Seção desconhecida. Use: ${SECOES.join(', ')}.` });
		const base = await preparar(req, res);
		if (!base) return;
		const { ctx, q } = base;
		let corpo;
		switch (secao) {
		case 'recebimentos': if (ctx.receber.bloqueado) return negar(res, ctx.receber); corpo = await titulos('receber', base, q); break;
		case 'pagamentos': if (ctx.pagar.bloqueado) return negar(res, ctx.pagar); corpo = await titulos('pagar', base, q); break;
		case 'orcamentos_pedidos': if (ctx.vendas.bloqueado) return negar(res, ctx.vendas); corpo = await orcamentosPedidos(base, q); break;
		case 'ops': if (ctx.ops.bloqueado) return negar(res, ctx.ops); corpo = await ordensProducao(base, q); break;
		case 'atividades': if (ctx.atividades.bloqueado) return negar(res, ctx.atividades); corpo = await atividadesDoProjeto(base, q); break;
		case 'vendas_vendedor': if (ctx.vendas.bloqueado) return negar(res, ctx.vendas); corpo = await vendasPorVendedor(req, base, q); break;
		case 'equipe': corpo = await equipe(base); break;
		case 'horas': {
			const [detalhe, porTarefa] = await Promise.all([
				require('./projeto_apontamento').horasDetalhe(req, base.codigo, base.per),
				S.disponivel().then((ok) => (ok ? horasPorTarefa(req, base) : { por_tarefa: [], horas_fora_das_tarefas: null, tarefas_visiveis: false })),
			]);
			corpo = { ...detalhe, ...porTarefa };
			break;
		}
		case 'retrabalhos': {
			const bloco = await retrabalhos.contexto(req, base.empresa);
			if (bloco.bloqueado) return negar(res, bloco);
			corpo = await retrabalhos.secao(bloco, base.codigo, { pg: paginacao(q), per: base.per, situacao: String(q.situacao || '') });
			break;
		}
		case 'burndown': corpo = await burndown(base); break;
		case 'sem_atividade': {
			if (ctx.receber.bloqueado && ctx.pagar.bloqueado) return negar(res, ctx.receber);
			const [[usa = {}], rec, pag] = await Promise.all([
				consultar(`SELECT COUNT(*) atividades FROM ${PUB()}.projeto_atividades a WHERE a.LIG_ID_PROJETO = ${base.codigo}`),
				ctx.receber.bloqueado ? ctx.receber : titulos('receber', base, q, { semAtividade: true }),
				ctx.pagar.bloqueado ? ctx.pagar : titulos('pagar', base, q, { semAtividade: true }),
			]);
			corpo = { usa_atividades: n(usa.atividades) > 0, recebimentos: rec, pagamentos: pag };
			break;
		}
		default: return res.status(404).json({ message: 'Seção desconhecida.' });
		}
		res.json({ secao, projeto: base.codigo, periodo: base.per ? { inicio: base.per.ini, fim: base.per.fim } : null, ...corpo });
	} catch (erro) {
		console.error('Erro ao montar a seção da análise do projeto:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao carregar a seção da análise do projeto.' });
	}
};

module.exports._interno = { tipoVenda, periodo, prazo, series, SECOES, burndown, horasPorTarefa, indicadoresDoProjeto, COMISSOES, sqlComissoes, sqlComissoesPgto, sqlNotasCompartilhadas, modoComissao, sqlCustos, sqlSerie };
