const publico = require('../../../databases/sq_publico');
const auditoria = require('../../../utils/auditoria');
const servicoPrecos = require('../../precos');
const vinculos = require('../../../controllers/compra/produto_vinculos');
const { ErroBaixa } = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const { analisar, resolverSelecao } = require('./analise');
const integracoes = require('./integracoes');

/*
 * Efetivação da Alteração dinâmica de produtos (AlteraGrupoProd.btnEfetuarClick) e das pendências manuais.
 *
 * Diferente do desktop: uma transação só (tudo ou nada; o desktop gravava passo a passo, sem transação); um produto
 * bloqueado (subgrupo de outro grupo, CEST fora do NCM novo, estrutura circular, descrição sem valor) impede a
 * gravação de todos; só os produtos que mudam são gravados e ganham DATA_RECAD; o histórico é por produto, campo a
 * campo; o custo médio é recalculado pela composição em todos os produtos em que o componente entrou ou saiu (o
 * desktop recalculava só os que ainda tinham o componente, e os que perdiam ficavam com o custo antigo).
 */

const { consultar } = consulta;
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });

function hoje() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const escaparHtml = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Recusa com a lista dos produtos bloqueados (até 30). */
function recusaBloqueados(bloqueados) {
	const lista = bloqueados.slice(0, 30).map((i) => `${i.codigo} - ${escaparHtml(i.descricao)}: ${escaparHtml(i.bloqueios.join('; '))}`).join('<br>');
	return new ErroBaixa(422, `${bloqueados.length} produto(s) da seleção não pode(m) receber a alteração:<br><small>${lista}${bloqueados.length > 30 ? '<br>…' : ''}</small><br><br>Desmarque-os ou ajuste a alteração. Enquanto estiverem na seleção, nada é gravado.`);
}

const porCampo = (itens, campo) => itens.filter((i) => i.mudancas.some((m) => m.campo === campo)).map((i) => i.codigo);

async function gravarCampos(r, t) {
	const a = r.alteracoes;
	const itens = r.itens.filter((i) => !i.ignorado);
	for (const [campo, c] of Object.entries(regras.CAMPOS_CODIGO)) {
		if (campo === 'subgrupo') continue;
		const lista = porCampo(itens, campo);
		if (lista.length) await executar(`UPDATE cad_prod SET ${c.coluna} = :v WHERE CODIGO IN (:lista)`, { v: a[campo].codigo, lista }, t);
	}
	// Subgrupo: o valor final de cada produto (o novo, ou 0 quando o atual não existe no grupo novo)
	const subgrupos = new Map();
	porCampo(itens, 'subgrupo').forEach((codigo) => {
		const v = r.extras.get(codigo).subgrupoFinal;
		subgrupos.set(v, [...(subgrupos.get(v) || []), codigo]);
	});
	for (const [v, lista] of subgrupos) await executar('UPDATE cad_prod SET SUBGRUPO = :v WHERE CODIGO IN (:lista)', { v, lista }, t);
	// CEST fora do NCM novo: "sem CEST" é '0' no desktop
	const semCest = porCampo(itens, 'cest');
	if (semCest.length) await executar("UPDATE cad_prod SET CEST = '0' WHERE CODIGO IN (:lista)", { lista: semCest }, t);
	const ativo = porCampo(itens, 'ativo');
	if (ativo.length) await executar('UPDATE cad_prod SET ATIVO = :v WHERE CODIGO IN (:lista)', { v: a.ativo, lista: ativo }, t);
	const compra = [...new Set([...porCampo(itens, 'compra_automatica'), ...porCampo(itens, 'fornecedor_compra_automatica')])];
	if (compra.length) {
		await executar('UPDATE cad_prod SET COMPRA_AUTOMATICA = :h, FORNECEDOR_COMPRA_AUTOMATICA_ID = :f WHERE CODIGO IN (:lista)',
			{ h: a.compra_automatica.habilitar, f: a.compra_automatica.fornecedor, lista: compra }, t);
	}
}

async function gravarDescricoes(r, t, e, data) {
	for (const codigo of porCampo(r.itens, 'descricao')) {
		const p = r.produtos.find((x) => Number(x.codigo) === codigo);
		const nova = r.extras.get(codigo).descricao;
		await executar(`UPDATE cad_prod SET ${e.cad_prod.DESCRICAO_ANTERIOR ? 'DESCRICAO_ANTERIOR = DESCRICAO, ' : ''}DESCRICAO = :nova WHERE CODIGO = :codigo`, { nova, codigo }, t);
		// Registro 0205 do SPED com a descrição anterior, como o cadastro de produtos (o desktop não gravava nesta tela)
		await vinculos.gravarReg205({ produto: codigo, descricaoAnterior: p.descricao, descricaoNova: nova, dataCadastro: p.data_cadastro, hoje: data }, t);
	}
}

/** Inclui/remove o componente e recalcula o custo médio pela composição. Devolve { custos: Map(produto -> { de, para }), tabelas, compostos }. */
async function gravarEstrutura(req, r, t, e) {
	const est = r.alteracoes.estrutura;
	const lista = porCampo(r.itens, 'estrutura');
	const resultado = { custos: new Map(), tabelas: 0, compostos: 0 };
	if (!est || !lista.length) return resultado;
	if (est.acao === 'inserir') {
		const seqs = new Map((await consultar('SELECT PRODUTO p, MAX(SEQ) s FROM com_prod WHERE PRODUTO IN (:lista) GROUP BY PRODUTO', { lista }, t)).map((l) => [Number(l.p), Number(l.s) || 0]));
		const colunas = ['PRODUTO', 'SEQ', 'SUBPRODUTO', 'QUANTIDADE', ...(e.com_prod.SINCRONIZADO ? ['SINCRONIZADO'] : []), ...(e.com_prod.PERDA ? ['PERDA'] : []), ...(e.com_prod.ORIGEM ? ['ORIGEM'] : [])];
		const valores = lista.flatMap((p) => [p, (seqs.get(p) || 0) + 1, est.subproduto, est.quantidade, ...(e.com_prod.SINCRONIZADO ? [0] : []), ...(e.com_prod.PERDA ? [0] : []), ...(e.com_prod.ORIGEM ? ['ESTRUTURA'] : [])]);
		await executar(`INSERT INTO com_prod (${colunas.join(', ')}) VALUES ${lista.map(() => `(${colunas.map(() => '?').join(', ')})`).join(', ')}`, valores, t);
	} else {
		await executar('DELETE FROM com_prod WHERE SUBPRODUTO = :s AND PRODUTO IN (:lista)', { s: est.subproduto, lista }, t);
	}
	// Custo médio pela nova composição (e os produtos que usam estes na estrutura, em cascata)
	for (const produto of lista) {
		const c = await servicoPrecos.atualizarCustoPelaComposicao(produto, { transaction: t, usuario: Number(req.userId) || 0 });
		if (c && c.alterado) {
			resultado.custos.set(produto, { de: c.custoAtual, para: c.novoCusto });
			resultado.tabelas += c.tabelas.length;
			resultado.compostos += c.compostos.length;
		}
	}
	return resultado;
}

async function gravarPrecode(r, t) {
	const c = r.alteracoes.cross_docking;
	for (const codigo of c ? porCampo(r.itens, 'cross_docking') : []) {
		const atual = r.extras.get(codigo).precode;
		const valores = {
			codigo, empresa: c.empresa, integrar: c.integrar, site: c.site_ativo, sincronizar: c.sincronizar, saldo: c.saldo, fixo: c.saldo_fixo,
			prazo: c.prazo_adicional !== null ? c.prazo_adicional : atual ? atual.prazo_adicional : null,
			tipo: c.tipo_estoque || (atual && atual.tipo_estoque) || 'AUTOMATICO',
		};
		if (atual) {
			await executar(`UPDATE produto_precode_filial SET INTEGRAR_PRECODE = :integrar, PRECODE_ATIVO = :site, SINCRONIZAR_ESTOQUE_PRECODE = :sincronizar,
				SALDO_DISPONIVEL_PRECODE = :saldo, VALOR_SALDO_FIXO_PRECODE = :fixo, PRAZO_ADICIONAL = :prazo, TIPO_ESTOQUE_PRECODE = :tipo WHERE ID = :id`, { ...valores, id: atual.id }, t);
		} else {
			await executar(`INSERT INTO produto_precode_filial (PRODUTO_ID, EMPRESA_ID, VALOR_SALDO_FIXO_PRECODE, SALDO_DISPONIVEL_PRECODE, SINCRONIZAR_ESTOQUE_PRECODE, PRECODE_ID,
				INTEGRAR_PRECODE, PRAZO_ADICIONAL, PRECODE_ATIVO, TIPO_ESTOQUE_PRECODE) VALUES (:codigo, :empresa, :fixo, :saldo, :sincronizar, 0, :integrar, :prazo, :site, :tipo)`, valores, t);
		}
		await executar('DELETE FROM produto_cd_precode_ids WHERE EMPRESA_ID = :empresa AND PRODUTO_ID = :codigo', valores, t);
		if (c.centros.length) {
			await executar(`INSERT INTO produto_cd_precode_ids (PRODUTO_ID, EMPRESA_ID, CENTRO_DISTRIBUICAO_ID) VALUES ${c.centros.map(() => '(?, ?, ?)').join(', ')}`,
				c.centros.flatMap((cd) => [codigo, c.empresa, String(cd)]), t);
		}
	}
	const s = r.alteracoes.skus_precode;
	const comSkus = s ? porCampo(r.itens, 'skus_precode') : [];
	if (comSkus.length) {
		// Como o desktop: os IDs de todas as filiais são trocados pela lista informada
		await executar('DELETE FROM produto_precode_ids WHERE PRODUTO_ID IN (:lista)', { lista: comSkus }, t);
		if (s.itens.length) {
			await executar(`INSERT INTO produto_precode_ids (PRODUTO_ID, EMPRESA_ID, PRECODE_ID) VALUES ${comSkus.flatMap(() => s.itens.map(() => '(?, ?, ?)')).join(', ')}`,
				comSkus.flatMap((p) => s.itens.flatMap((i) => [p, i.empresa, i.precode_id])), t);
		}
	}
}

// Linhas do log do desktop, como as que ele grava nesta rotina
function resumoDesktop(r, alterados) {
	const a = r.alteracoes;
	const qtd = (campo) => porCampo(r.itens, campo).length;
	const linhas = [];
	const add = (campo, texto) => { if (qtd(campo)) linhas.push(`${texto} (${qtd(campo)} produto(s))`); };
	add('grupo', `ALTERAÇÃO MÚLTIPLA DE GRUPOS DE PRODUTOS - Grupo Cód.: ${a.grupo && a.grupo.codigo}`);
	add('subgrupo', `ALTERAÇÃO MÚLTIPLA DE SUBGRUPOS DE PRODUTOS - Subgrupo Cód.: ${a.subgrupo ? a.subgrupo.codigo : 0}`);
	add('categoria', `ALTERAÇÃO MÚLTIPLA DE CATEGORIAS DE PRODUTOS - Categoria Cód.: ${a.categoria && a.categoria.codigo}`);
	add('marca', `ALTERAÇÃO MÚLTIPLA DE MARCAS DE PRODUTOS - Marcas Cód.: ${a.marca && a.marca.codigo}`);
	add('modelo', `ALTERAÇÃO MÚLTIPLA DO MODELOS DE PRODUTOS - Novo Modelo Cód.: ${a.modelo && a.modelo.codigo}`);
	add('class_fiscal', `ALTERAÇÃO MÚLTIPLA DE CLASSIFICAÇÃO FISCAL DE PRODUTOS - Class. Fiscal Cód.: ${a.class_fiscal && a.class_fiscal.codigo}`);
	add('ativo', `ALTERAÇÃO MÚLTIPLA DE PRODUTOS PARA ${a.ativo === 'S' ? 'ATIVO' : 'INATIVO'}`);
	if (a.compra_automatica && (qtd('compra_automatica') || qtd('fornecedor_compra_automatica'))) {
		linhas.push(`ALTERAÇÃO MÚLTIPLA DE COMPRA AUTOMÁTICA DE PRODUTOS - COMPRA AUTOMATICA = "${a.compra_automatica.habilitar}" FORNECEDOR ${a.compra_automatica.fornecedor}`);
	}
	if (a.estrutura) add('estrutura', `ALTERAÇÃO MÚLTIPLA DE PRODUTOS: ${a.estrutura.acao === 'inserir' ? 'inserção novo item' : 'remoção do item'} (${a.estrutura.subproduto}) ${a.estrutura.acao === 'inserir' ? 'na' : 'da'} composição dos produtos`);
	add('descricao', 'ALTERAÇÃO MÚLTIPLA DA DESCRIÇÃO DE PRODUTOS PELO MODELO');
	if (a.cross_docking) add('cross_docking', `ALTERAÇÃO MÚLTIPLA DE CROSS-DOCKING DE PRODUTOS FILIAL=${a.cross_docking.empresa}`);
	add('skus_precode', 'ALTERAÇÃO MÚLTIPLA DE PRODUTOS/SKUS PRECODE');
	return linhas.map((l) => `[cad_prod] ${l} - ALTERAÇÃO DINÂMICA DE PRODUTOS (MaestriaTech). PRODUTOS (${alterados.join(',')})`.slice(0, 5000));
}

/** POST /produto_alteracao — grava tudo numa transação. */
async function efetivar(req, body) {
	const e = await consulta.estrutura();
	const data = hoje();
	const resultado = await publico.transaction(async (t) => {
		const r = await analisar(req, body, t);
		if (r.status) throw new ErroBaixa(r.status, r.message, r.erros);
		if (r.bloqueados.length) throw recusaBloqueados(r.bloqueados);
		const alterados = r.itens.filter((i) => !i.ignorado).map((i) => i.codigo);
		if (!alterados.length) return { ...r, alterados, custo: { custos: new Map(), tabelas: 0, compostos: 0 }, pendencias: [] };
		await gravarCampos(r, t);
		await gravarDescricoes(r, t, e, data);
		await gravarPrecode(r, t);
		const custo = await gravarEstrutura(req, r, t, e);
		await executar('UPDATE cad_prod SET DATA_RECAD = :data WHERE CODIGO IN (:alterados)', { data, alterados }, t);
		const pendencias = await integracoes.avisarAlterados(req, t, alterados);
		// "Ativo no site" do cross-docking: o desktop gera também as pendências de estoque da Precode na filial
		const cd = r.alteracoes.cross_docking;
		if (cd && cd.site_ativo === 'S' && porCampo(r.itens, 'cross_docking').length) {
			const m = await integracoes.gerarManual(req, t, 'precode_estoque', porCampo(r.itens, 'cross_docking'), cd.empresa);
			pendencias.push(...m.resumo);
		}
		return { ...r, alterados, custo, pendencias };
	});

	// Histórico por produto (banco xlog), depois do commit: o "de → para" da prévia, mais o custo recalculado
	const rotulos = { ...regras.ROTULOS, custo_medio: 'Custo médio (pela composição)' };
	for (const i of resultado.itens.filter((x) => !x.ignorado)) {
		const antes = Object.fromEntries(i.mudancas.map((m) => [m.campo, m.de]));
		const depois = Object.fromEntries(i.mudancas.map((m) => [m.campo, m.para]));
		const custo = resultado.custo.custos.get(i.codigo);
		if (custo) { antes.custo_medio = custo.de; depois.custo_medio = custo.para; }
		await auditoria.registrar(req, { tabela: 'cad_prod', entidade: 'Produto', registroId: i.codigo, acao: 'A', descricao: i.descricao, rotulos, antes, depois });
	}
	for (const linha of resumoDesktop(resultado, resultado.alterados)) await auditoria.logDesktop(req, 'A', linha);

	const n = resultado.alterados.length;
	return {
		message: n ? `${n} produto(s) alterado(s)${resultado.ignorados ? `; ${resultado.ignorados} já estava(m) com os valores novos e foi(ram) ignorado(s)` : ''}.` : 'Nenhum produto precisou ser alterado: todos já estavam com os valores novos.',
		alterados: n, ignorados: resultado.ignorados, total: resultado.itens.length,
		por_campo: Object.fromEntries(Object.keys(regras.ROTULOS).map((c) => [c, porCampo(resultado.itens, c).length]).filter(([, v]) => v)),
		custo: { produtos: resultado.custo.custos.size, tabelas: resultado.custo.tabelas, compostos: resultado.custo.compostos },
		pendencias: resultado.pendencias,
	};
}

/* ------------------------------------------------------------------ pendências manuais */

const LOG_MANUAL = {
	plug4_produto: 'GEROU AS PENDENCIAS DE PRODUTO PLUG4MARKET MANUALMENTE',
	plug4_foto: 'GEROU AS PENDENCIAS DE FOTO DE PRODUTO PLUG4MARKET MANUALMENTE',
	plug4_estoque: 'GEROU AS PENDENCIAS DE ESTOQUE DE PRODUTO PLUG4MARKET MANUALMENTE',
	precode_estoque: 'GEROU AS PENDENCIAS DE ESTOQUE DE PRODUTO PRECODE MANUALMENTE PELA ALTERAÇÃO DINÂMICA',
};

/** POST /produto_alteracao/pendencias — { selecao, tipo, empresa }. */
async function pendencias(req, body = {}) {
	const tipo = String(body.tipo || '');
	const m = integracoes.MANUAIS[tipo];
	if (!m) throw new ErroBaixa(422, 'Escolha qual pendência gerar.');
	const empresas = m.api === 'PRECODE' ? await consulta.empresasPrecode() : await consulta.empresasPlug4();
	const empresa = empresas.find((x) => x.filial === Number(body.empresa));
	if (!empresa) throw new ErroBaixa(422, `Escolha uma filial com a integração ${m.api === 'PRECODE' ? 'Precode' : 'MaestriaTech Marketplace'} ativa.`);
	const codigos = await resolverSelecao(req, body.selecao || {});
	if (!codigos.length) throw new ErroBaixa(422, 'Selecione ao menos um produto.');
	if (codigos.length > regras.LIMITE) throw new ErroBaixa(422, `As pendências manuais atendem até ${regras.LIMITE} produtos por vez; a seleção tem ${codigos.length}. Refine os filtros.`);
	const r = await publico.transaction((t) => integracoes.gerarManual(req, t, tipo, codigos, empresa.filial));
	if (r.linhas) await auditoria.logDesktop(req, '5', `${LOG_MANUAL[tipo]} (MaestriaTech). FILIAL ${empresa.filial}. PRODUTOS: ${codigos.join(',')}`.slice(0, 5000));
	return {
		...r, filial: empresa,
		message: r.linhas
			? `${r.linhas.toLocaleString('pt-BR')} pendência(s) de ${m.rotulo} gerada(s) para a filial ${empresa.nome}.`
			: `Nenhum dos ${codigos.length} produto(s) está marcado para ${m.api === 'PRECODE' ? 'a Precode' : 'o MaestriaTech Marketplace'} na filial ${empresa.nome}; nenhuma pendência foi gerada.`,
	};
}

module.exports = { efetivar, pendencias };
