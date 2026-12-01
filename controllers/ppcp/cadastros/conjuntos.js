const { PRODUCAO, PUBLICO, contar, qtd, ativoSql, filtroAtivo, tem } = require('./util');

/*
 * PPCP > Cadastros > Conjuntos (conjunto + itemconjunto). Regras do desktop (CadConjunto.pas / Conjuntos.pas):
 * descrição obrigatória, referência do conjunto, gabarito de montagem e observação; pelo menos uma ferramenta, cada
 * uma com a quantidade total (número inteiro maior que zero). O item grava o PRODUTO da ferramenta em COD_PROD (como
 * a gravação do desktop). Os itens são parte do conjunto: apagados com ele. Em uso (não exclui): máquinas.
 */

const QTD_ITENS = () => qtd(`${PRODUCAO}.itemconjunto i`, 'i.CONJUNTO = cj.CODIGO');
const QTD_MAQUINAS = () => qtd(`${PRODUCAO}.maquinas_conjunto mc`, 'mc.ID_CONJUNTO = cj.CODIGO');

module.exports = {
	chave: 'conjuntos',
	tela: 'ppcp_conjuntos',
	item: '429',
	tabela: 'conjunto',
	alias: 'cj',
	colunasOpcionais: [['conjunto', 'ATIVO'], ['itemoperacao', 'FERRAMENTA_TIPO'], ['operacao_producao', 'FERRAMENTA_TIPO']],
	nome: { singular: 'conjunto', plural: 'conjuntos', artigo: 'o' },
	semUso: 'desmarque-o e exclua os demais, ou inative o cadastro (o conjunto inativo continua nas etapas que já o usam)',

	select: () => `cj.CODIGO codigo, cj.DESCRICAO descricao, cj.REF_CONJUNTO ref_conjunto, cj.GABARITO gabarito, cj.OBS obs,
		${QTD_ITENS()} qtd_itens, ${QTD_MAQUINAS()} qtd_maquinas, ${ativoSql('cj', 'conjunto')} ativo`,
	busca: { textos: ['cj.DESCRICAO', 'cj.REF_CONJUNTO', 'cj.GABARITO'], codigos: ['cj.CODIGO'] },
	filtros: {
		ativo: filtroAtivo('cj', 'conjunto'),
	},
	ordenacoes: { ativo: 'ativo', codigo: 'cj.CODIGO', descricao: 'cj.DESCRICAO', ref_conjunto: 'cj.REF_CONJUNTO', gabarito: 'cj.GABARITO', qtd_itens: 'qtd_itens', qtd_maquinas: 'qtd_maquinas' },
	ordemPadrao: 'descricao',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cj.CODIGO' },
		get ativo() { return { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ativoSql('cj', 'conjunto') }; },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'cj.DESCRICAO' },
		ref_conjunto: { rotulo: 'Referência do conjunto', grupo: 'Identificação', tipo: 'texto', sql: 'cj.REF_CONJUNTO' },
		gabarito: { rotulo: 'Gabarito de montagem', grupo: 'Identificação', tipo: 'texto', sql: 'cj.GABARITO' },
		obs: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', sql: 'cj.OBS' },
		get ferramenta() {
			return { rotulo: 'Contém a ferramenta (descrição)', grupo: 'Ferramentas', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(p.DESCRICAO SEPARATOR ' | ') FROM ${PRODUCAO}.itemconjunto i JOIN ${PUBLICO}.cad_prod p ON p.CODIGO = i.COD_PROD WHERE i.CONJUNTO = cj.CODIGO)` };
		},
		get qtd_itens() { return { rotulo: 'Quantidade de ferramentas', grupo: 'Ferramentas', tipo: 'numero', sql: QTD_ITENS() }; },
		get qtd_maquinas() { return { rotulo: 'Máquinas que usam', grupo: 'Uso', tipo: 'numero', sql: QTD_MAQUINAS() }; },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Conjunto', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		ref_conjunto: { rotulo: 'Referência', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'ref_conjunto', ordem: 'ref_conjunto' },
		gabarito: { rotulo: 'Gabarito de montagem', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'gabarito', ordem: 'gabarito' },
		obs: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', dado: 'obs', ordem: false },
		qtd_itens: { rotulo: 'Ferramentas', grupo: 'Ferramentas', tipo: 'numero', padrao: true, dado: 'qtd_itens', ordem: 'qtd_itens' },
		qtd_maquinas: { rotulo: 'Máquinas', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_maquinas', ordem: 'qtd_maquinas' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	atalhos: [
		{ nome: 'Sem máquina', definicao: { op: 'E', itens: [{ campo: 'qtd_maquinas', operador: 'igual', valor: 0 }] } },
	],

	async montar(body, { v, consultar }) {
		const dados = {
			DESCRICAO: v.texto('descricao', 'a descrição', { max: 100, obrigatorio: true }),
			REF_CONJUNTO: v.texto('ref_conjunto', 'a referência do conjunto', { max: 100 }),
			GABARITO: v.texto('gabarito', 'o gabarito de montagem', { max: 100 }),
			OBS: v.texto('obs', 'a observação', { max: 255 }),
		};
		// Itens: [{ ferramenta, quantidade }] — grava o produto da ferramenta
		const itens = [];
		const lista = v.lista('itens');
		if (!lista.length) v.problema('Informe pelo menos uma ferramenta no conjunto');
		const codigos = [...new Set(lista.map((i) => parseInt(i && i.ferramenta, 10) || 0).filter(Boolean))];
		const ferramentas = codigos.length
			? Object.fromEntries((await consultar(`SELECT f.CODIGO c, f.PRODUTO p, TRIM(cp.DESCRICAO) d FROM ${PRODUCAO}.ferramentas f LEFT JOIN ${PUBLICO}.cad_prod cp ON cp.CODIGO = f.PRODUTO WHERE f.CODIGO IN (:lista)`, { lista: codigos })).map((r) => [Number(r.c), r]))
			: {};
		// Itens antigos com produto sem cadastro de ferramenta (gravados pelo desktop) continuam aceitos
		const semFerramenta = [...new Set(lista.filter((i) => i && !(parseInt(i.ferramenta, 10) > 0)).map((i) => parseInt(i.produto, 10) || 0).filter(Boolean))];
		const avulsos = semFerramenta.length
			? Object.fromEntries((await consultar(`SELECT CODIGO p, TRIM(DESCRICAO) d FROM ${PUBLICO}.cad_prod WHERE CODIGO IN (:lista)`, { lista: semFerramenta })).map((r) => [Number(r.p), r]))
			: {};
		const produtos = new Set();
		lista.forEach((item, i) => {
			const codigo = parseInt(item && item.ferramenta, 10) || 0;
			const quantidade = Number(String(item && item.quantidade).replace(',', '.'));
			const f = codigo ? ferramentas[codigo] : avulsos[parseInt(item && item.produto, 10) || 0];
			if (!f) return v.problema(`Item ${i + 1}: ferramenta ${codigo || '(vazia)'} não encontrada`);
			if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 99999) v.problema(`Item ${i + 1} (${f.d || codigo}): a quantidade total deve ser um número inteiro de 1 a 99.999`);
			if (produtos.has(Number(f.p))) return v.problema(`Item ${i + 1} (${f.d || codigo}): a ferramenta está repetida no conjunto`);
			produtos.add(Number(f.p));
			itens.push({ produto: Number(f.p), quantidade });
		});
		return { dados, listas: { itens } };
	},

	// Mantém o código dos itens que continuam (só atualiza a quantidade), apaga os retirados e inclui os novos
	async gravarListas(codigo, { itens = [] }, { executar, consultar }) {
		const atuais = await consultar(`SELECT CODIGO id, COD_PROD produto FROM ${PRODUCAO}.itemconjunto WHERE CONJUNTO = :codigo`, { codigo });
		const porProduto = new Map(atuais.map((a) => [Number(a.produto), a.id]));
		const manter = new Set();
		for (const item of itens) {
			const id = porProduto.get(item.produto);
			if (id && !manter.has(id)) {
				manter.add(id);
				await executar(`UPDATE ${PRODUCAO}.itemconjunto SET QTDE_TOTAL = :quantidade WHERE CODIGO = :id`, { quantidade: item.quantidade, id });
			} else {
				await executar(`INSERT INTO ${PRODUCAO}.itemconjunto (CONJUNTO, COD_PROD, QTDE_TOTAL) VALUES (:codigo, :produto, :quantidade)`, { codigo, ...item });
			}
		}
		const apagar = atuais.map((a) => a.id).filter((id) => !manter.has(id));
		if (apagar.length) await executar(`DELETE FROM ${PRODUCAO}.itemconjunto WHERE CODIGO IN (:apagar)`, { apagar });
	},
	async excluirFilhos(lista, { executar }) {
		await executar(`DELETE FROM ${PRODUCAO}.itemconjunto WHERE CONJUNTO IN (:lista)`, { lista });
	},
	async detalhar(r, { consultar }) {
		r.itens = await consultar(`
			SELECT i.CODIGO id, i.COD_PROD produto, i.QTDE_TOTAL quantidade, TRIM(p.DESCRICAO) descricao_produto, TRIM(p.NUM_ORIGINAL) num_original,
			       (SELECT MIN(f.CODIGO) FROM ${PRODUCAO}.ferramentas f WHERE f.PRODUTO = i.COD_PROD) ferramenta,
			       (SELECT MIN(f.REFERENCIA) FROM ${PRODUCAO}.ferramentas f WHERE f.PRODUTO = i.COD_PROD) referencia
			  FROM ${PRODUCAO}.itemconjunto i
			  LEFT JOIN ${PUBLICO}.cad_prod p ON p.CODIGO = i.COD_PROD
			 WHERE i.CONJUNTO = :codigo ORDER BY i.CODIGO`, { codigo: r.codigo });
	},

	usos: () => [
		{ nome: 'máquina(s)', sql: contar(`${PRODUCAO}.maquinas_conjunto`, 'ID_CONJUNTO = :codigo') },
		// Etapas de roteiro e operações de OP com conjunto (FERRAMENTA com FERRAMENTA_TIPO = 'C', quando a coluna existe)
		...(tem('itemoperacao', 'FERRAMENTA_TIPO') ? [{ nome: 'etapa(s) de roteiro', sql: contar(`${PRODUCAO}.itemoperacao`, "FERRAMENTA = :codigo AND FERRAMENTA_TIPO = 'C'") }] : []),
		...(tem('operacao_producao', 'FERRAMENTA_TIPO') ? [{ nome: 'operação(ões) de ordem de produção', sql: contar(`${PRODUCAO}.operacao_producao`, "FERRAMENTA = :codigo AND FERRAMENTA_TIPO = 'C'") }] : []),
	],
	rotulos: { ativo: 'Situação', descricao: 'Descrição', ref_conjunto: 'Referência do conjunto', gabarito: 'Gabarito de montagem', obs: 'Observação', itens: 'Ferramentas (quantidade total)' },
	paraLog: (r) => ({
		ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo',
		descricao: r.descricao, ref_conjunto: r.ref_conjunto, gabarito: r.gabarito, obs: r.obs,
		itens: (r.itens || []).map((i) => `${i.descricao_produto || `Produto ${i.produto}`}: ${i.quantidade}`).join('; '),
	}),
	descricao: (r) => r.descricao,
};
