/*
 * Regras puras da Alteração dinâmica de produtos (sem banco): o que cada campo grava, o "de → para" de cada produto e
 * a descrição personalizada (modelo com variáveis, como o AlteraGrupoProd.getDescricaoProdutoPersonalizada do desktop).
 */

const LIMITE = 1000;
const MAX_DESCRICAO = 150;

// Campos de cad_prod trocados por um código (0 = remover, onde o cadastro aceita ficar sem)
const CAMPOS_CODIGO = {
	grupo: { coluna: 'GRUPO', rotulo: 'Grupo', aceitaZero: false },
	subgrupo: { coluna: 'SUBGRUPO', rotulo: 'Subgrupo', aceitaZero: true, semValor: 'Sem subgrupo' },
	categoria: { coluna: 'CATEGORIA', rotulo: 'Categoria', aceitaZero: true, semValor: 'Sem categoria' },
	marca: { coluna: 'MARCA', rotulo: 'Marca', aceitaZero: true, semValor: 'Sem marca' },
	modelo: { coluna: 'ID_MODELO', rotulo: 'Modelo', aceitaZero: true, semValor: 'Sem modelo' },
	class_fiscal: { coluna: 'CLASS_FISCAL', rotulo: 'Classificação fiscal (NCM)', aceitaZero: false },
};

const ROTULOS = {
	...Object.fromEntries(Object.entries(CAMPOS_CODIGO).map(([k, c]) => [k, c.rotulo])),
	cest: 'CEST', ativo: 'Situação', compra_automatica: 'Compra automática', fornecedor_compra_automatica: 'Fornecedor da compra automática',
	descricao: 'Descrição', estrutura: 'Estrutura', cross_docking: 'Cross-docking Precode', skus_precode: 'IDs (SKUs) Precode',
};

const SINCRONIZAR = { ESTOQUE_REAL: 'Estoque real', ESTOQUE_ATUAL: 'Estoque atual', ESTOQUE_CUSTOMIZADO: 'Estoque customizado' };
const TIPOS_ESTOQUE = { AUTOMATICO: 'Automático', FIXO: 'Fixo', BAIXANDO: 'Baixando' };

const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
const rotuloCodigo = (codigo, nome, semValor) => (Number(codigo) ? `${nome || '?'} (${codigo})` : semValor || '—');
const sn = (v) => (v === 'S' ? 'Sim' : 'Não');

/* ------------------------------------------------------------------ descrição personalizada */

// O desktop grava as variáveis com acento ([GRADE.CÓDIGO]); aceita também sem acento, em qualquer caixa
const semAcento = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const PROPRIEDADES = {
	CODIGO: 'codigo', DESCRICAO: 'descricao', 'DESCRICAO REDUZIDA': 'descricao_reduzida', VALOR: 'valor', VALOR_REDUZIDO: 'valor_reduzido', 'VALOR REDUZIDO': 'valor_reduzido',
};

/** Variáveis do modelo, na ordem em que aparecem: [{ marca: '[COR.VALOR]', objeto: 'COR', propriedade: 'valor' }]. */
function variaveisDoModelo(modelo) {
	const lista = [];
	for (const m of String(modelo || '').matchAll(/\[([^\][.]+)\.([^\][]+)\]/g)) {
		lista.push({ marca: m[0], objeto: semAcento(m[1]), propriedade: PROPRIEDADES[semAcento(m[2])] || null, original: m[2] });
	}
	return lista;
}

/**
 * Monta a descrição de um produto. `dados` = { produto, grade, grupo, subgrupo, caracteristicas: { 'COR': {...} } }, cada
 * um com codigo/descricao/descricao_reduzida (características: descricao, descricao_reduzida, valor, valor_reduzido).
 * Devolve { descricao, faltando: ['COR.VALOR'] }: o desktop deixava a variável sem valor escrita na descrição; aqui o
 * produto é bloqueado. O desktop também trocava DESCRIÇÃO por DESCRIÇÃO REDUZIDA das características; aqui não.
 */
function montarDescricao(modelo, dados) {
	const faltando = [];
	const resultado = String(modelo || '').replace(/\[([^\][.]+)\.([^\][]+)\]/g, (marca, objetoBruto, propBruta) => {
		const objeto = semAcento(objetoBruto);
		const propriedade = PROPRIEDADES[semAcento(propBruta)];
		const fonte = ['PRODUTO', 'GRADE', 'GRUPO', 'SUBGRUPO'].includes(objeto)
			? dados[objeto.toLowerCase()]
			: (dados.caracteristicas || {})[objeto];
		const valor = fonte && propriedade ? texto(fonte[propriedade]) : '';
		if (!valor) { faltando.push(`${objetoBruto}.${propBruta}`); return ''; }
		return valor;
	});
	return { descricao: resultado.replace(/\s+/g, ' ').trim(), faltando };
}

/* ------------------------------------------------------------------ de → para */

/**
 * Mudanças de um produto: [{ campo, rotulo, de, para }] e os problemas que impedem gravar o produto (bloqueios).
 * `p` = produto lido (consulta.lerProdutos), `a` = alterações validadas (consulta.lerAlteracoes), `extra` = dados
 * calculados por produto (descrição nova, subgrupo válido no grupo novo, CEST do NCM novo, estrutura).
 */
function mudancasDo(p, a, extra = {}) {
	const lista = [];
	const bloqueios = [];
	const push = (campo, de, para) => lista.push({ campo, rotulo: ROTULOS[campo], de, para });

	for (const [campo, c] of Object.entries(CAMPOS_CODIGO)) {
		if (campo === 'subgrupo') continue;
		if (a[campo] === undefined) continue;
		if (Number(p[campo]) !== a[campo].codigo) push(campo, rotuloCodigo(p[campo], p[`${campo}_nome`], c.semValor), a[campo].rotulo);
	}

	// Subgrupo: o código só vale dentro do grupo (subgrupos.COD_GRUPO)
	const grupoFinal = a.grupo ? a.grupo.codigo : Number(p.grupo);
	if (a.subgrupo !== undefined) {
		if (a.subgrupo.codigo && extra.subgrupoValido === false) bloqueios.push(`o subgrupo ${a.subgrupo.codigo} não pertence ao grupo ${grupoFinal} do produto`);
		else if (Number(p.subgrupo) !== a.subgrupo.codigo || (a.grupo && Number(p.grupo) !== a.grupo.codigo)) {
			push('subgrupo', rotuloCodigo(p.subgrupo, p.subgrupo_nome, 'Sem subgrupo'), extra.subgrupoRotulo || a.subgrupo.rotulo);
		}
	} else if (a.grupo && Number(p.grupo) !== a.grupo.codigo && Number(p.subgrupo)) {
		// Trocou só o grupo: o subgrupo continua se existir no grupo novo; senão fica sem (o desktop deixava um par inválido)
		if (extra.subgrupoValido === false) push('subgrupo', rotuloCodigo(p.subgrupo, p.subgrupo_nome, 'Sem subgrupo'), 'Sem subgrupo (não existe no grupo novo)');
	}

	// NCM novo com o CEST do produto fora da lista do NCM: limpa (com a opção) ou bloqueia
	if (a.class_fiscal && Number(p.class_fiscal) !== a.class_fiscal.codigo && extra.cestInvalido) {
		if (a.class_fiscal.limparCest) push('cest', p.cest, 'Sem CEST (não é do NCM novo)');
		else bloqueios.push(`o CEST ${p.cest} não é do NCM ${a.class_fiscal.ncm || a.class_fiscal.codigo}; marque "Limpar o CEST que não for do NCM novo" ou ajuste o cadastro`);
	}

	if (a.ativo !== undefined && p.ativo !== a.ativo) push('ativo', p.ativo === 'N' ? 'Inativo' : 'Ativo', a.ativo === 'N' ? 'Inativo' : 'Ativo');

	if (a.compra_automatica) {
		const c = a.compra_automatica;
		if (p.compra_automatica !== c.habilitar) push('compra_automatica', sn(p.compra_automatica), sn(c.habilitar));
		if (Number(p.fornecedor_compra_automatica) !== c.fornecedor) {
			push('fornecedor_compra_automatica', rotuloCodigo(p.fornecedor_compra_automatica, p.fornecedor_compra_automatica_nome, 'Sem fornecedor'), c.rotulo);
		}
	}

	if (a.estrutura) {
		const e = a.estrutura;
		if (Number(p.codigo) === e.subproduto) bloqueios.push('o produto não pode ser componente dele mesmo');
		else if (extra.ciclo) bloqueios.push(`o componente ${e.subproduto} já usa este produto na estrutura dele (${extra.ciclo.join(' › ')}); a estrutura ficaria circular`);
		else if (e.acao === 'inserir' && !extra.temComponente) push('estrutura', 'Sem o componente', `Inclui ${e.rotulo}: ${e.quantidadeTexto}`);
		else if (e.acao === 'remover' && extra.temComponente) push('estrutura', `Tem ${e.rotulo}`, 'Remove o componente');
	}

	if (a.descricao) {
		if (extra.descricao === undefined) bloqueios.push('não foi possível montar a descrição');
		else if (extra.descricaoFaltando && extra.descricaoFaltando.length) bloqueios.push(`a descrição usa ${extra.descricaoFaltando.map((v) => `[${v}]`).join(', ')}, que o produto não tem`);
		else if (!extra.descricao) bloqueios.push('a descrição ficaria vazia');
		else if (extra.descricao.length > MAX_DESCRICAO) bloqueios.push(`a descrição ficaria com ${extra.descricao.length} caracteres (o máximo é ${MAX_DESCRICAO})`);
		else if (extra.descricao !== texto(p.descricao)) push('descricao', texto(p.descricao), extra.descricao);
	}

	if (a.cross_docking) {
		const c = a.cross_docking;
		const atual = extra.precode;
		const de = atual ? resumoCrossDocking(atual) : 'Sem cadastro na filial';
		const para = resumoCrossDocking(c, atual);
		const mudouCentros = atual ? (atual.centros || []).join(',') !== c.centros.join(',') : true;
		if (de !== para || mudouCentros) push('cross_docking', `${de}${atual && atual.centros.length ? ` · CDs ${atual.centros.join(', ')}` : ''}`, `${para}${c.centros.length ? ` · CDs ${c.centros.join(', ')}` : ' · sem CD'}`);
	}

	if (a.skus_precode) {
		const atuais = (extra.skus || []).join(', ') || 'Nenhum';
		const novos = a.skus_precode.itens.map((i) => `${i.empresa}:${i.precode_id}`).join(', ') || 'Nenhum';
		if (atuais !== novos) push('skus_precode', atuais, novos);
	}
	return { mudancas: lista, bloqueios };
}

/** Texto do cross-docking de uma filial ("Integrar: Sim · Ativo no site: Não · Estoque atual · Saldo calculado"). */
function resumoCrossDocking(c, atual = null) {
	const tipo = c.tipo_estoque !== undefined && c.tipo_estoque !== null ? c.tipo_estoque : atual && atual.tipo_estoque;
	const prazo = c.prazo_adicional !== undefined && c.prazo_adicional !== null ? c.prazo_adicional : atual && atual.prazo_adicional;
	return [
		`Integrar: ${sn(c.integrar)}`,
		`Ativo no site: ${sn(c.site_ativo)}`,
		SINCRONIZAR[c.sincronizar] || c.sincronizar || '—',
		c.saldo === 'FIXO' ? `Saldo fixo ${Number(c.saldo_fixo || 0).toLocaleString('pt-BR')}` : 'Saldo calculado',
		...(prazo !== undefined && prazo !== null && prazo !== '' ? [`Prazo adicional ${prazo} dia(s)`] : []),
		...(tipo ? [`Tipo ${TIPOS_ESTOQUE[tipo] || tipo}`] : []),
	].join(' · ');
}

/** Lista de códigos (codificados ou não) sem repetição, só inteiros positivos. */
function listaCodigos(lista, decodificar = (v) => v) {
	return [...new Set((Array.isArray(lista) ? lista : String(lista || '').split(','))
		.map((c) => Number(decodificar(c))).filter((c) => Number.isInteger(c) && c > 0))];
}

module.exports = {
	LIMITE, MAX_DESCRICAO, CAMPOS_CODIGO, ROTULOS, SINCRONIZAR, TIPOS_ESTOQUE,
	variaveisDoModelo, montarDescricao, mudancasDo, resumoCrossDocking, listaCodigos, rotuloCodigo, semAcento,
};
