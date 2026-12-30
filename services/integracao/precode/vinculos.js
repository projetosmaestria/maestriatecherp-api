const b = require('../../financeiro/baixa/banco');
const empresas = require('./empresas');
const { texto } = require('./regras');

const { ErroBaixa } = b;

/*
 * Configuração Precode do produto e da grade por empresa (SAX desktop: integracoes/precode/uFrmProdutoPrecodeFilial.pas,
 * aberta em Produtos e Grades). Na web: Mais ações > Precode.
 *
 * Tabelas do desktop (publico): produto_precode_filial / grade_precode_filial (uma linha por registro e empresa),
 * produto_precode_ids / grade_precode_ids (códigos na Precode) e produto_cd_precode_ids / grade_cd_precode_ids (centros de
 * distribuição do saldo fixo).
 *
 * Diferenças conscientes em relação ao desktop:
 *   - grava só as empresas enviadas (o desktop regravava todas as ativas) e o campo que não veio mantém o valor;
 *   - ao aplicar aos produtos da grade, leva também o prazo adicional e o tipo de estoque, que o desktop esquecia.
 */

const TIPOS = {
	produto: { origem: 'cad_prod', nome: 'O produto', entidade: 'Produto', coluna: 'PRODUTO_ID', filial: 'produto_precode_filial', ids: 'produto_precode_ids', centros: 'produto_cd_precode_ids', status: ['STATUS_PRODUTO', 6] },
	grade: { origem: 'grades', nome: 'A grade', entidade: 'Grade de produtos', coluna: 'GRADE_ID', filial: 'grade_precode_filial', ids: 'grade_precode_ids', centros: 'grade_cd_precode_ids', status: ['STATUS_GRADE', 10] },
};
const SALDOS = { CALCULADO: 'Calculado pelo sistema', FIXO: 'Saldo fixo' };
const SINCRONIZAR = { ESTOQUE_REAL: 'Estoque real', ESTOQUE_ATUAL: 'Estoque atual', ESTOQUE_CUSTOMIZADO: 'Estoque customizado' };
const TIPOS_ESTOQUE = { AUTOMATICO: 'Automático', FIXO: 'Fixo', BAIXANDO: 'Baixando' };
const SIM_NAO = { S: 'Sim', N: 'Não' };
const PADRAO = { integrar: 'N', ativo: 'N', saldo: 'CALCULADO', saldo_fixo: 0, sincronizar: 'ESTOQUE_ATUAL', prazo_adicional: 0, tipo_estoque: 'AUTOMATICO', agrupador: '', codigos: [], centros: [] };
const LISTAS = { integrar: [SIM_NAO, 'integrar'], ativo: [SIM_NAO, 'ativo no painel'], saldo: [SALDOS, 'saldo disponível'], sincronizar: [SINCRONIZAR, 'estoque enviado'], tipo_estoque: [TIPOS_ESTOQUE, 'tipo de estoque'] };
const LIMITE_CODIGO = 20;
const MAX_CODIGOS = 50;

const tipoDe = (tipo) => {
	if (!Object.prototype.hasOwnProperty.call(TIPOS, tipo)) throw new ErroBaixa(404, 'Informe produto ou grade.');
	return TIPOS[tipo];
};

async function registro(tipo, id) {
	const t = tipoDe(tipo);
	const [r] = await b.consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${b.PUB()}.${t.origem} WHERE CODIGO = :id`, { id: Number(id) || 0 });
	if (!r) throw new ErroBaixa(404, `${t.nome} ${Number(id) || ''} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.`);
	return { codigo: Number(r.codigo), descricao: r.descricao || '' };
}

const centrosAtivos = () => b.consultar(`SELECT ID id, TRIM(DESCRICAO) nome FROM ${b.PUB()}.centro_distribuicao WHERE ATIVO = 'S' ORDER BY ID`);

/** Configuração gravada do registro nas empresas: Map(empresa → valores, com `linha` = ID gravado ou 0). */
async function ler(tipo, id, lista, tr = null) {
	const t = tipoDe(tipo);
	const mapa = new Map(lista.map((e) => [Number(e), { ...PADRAO, codigos: [], centros: [], linha: 0 }]));
	if (!lista.length) return mapa;
	const p = { id, lista };
	const linhas = await b.consultar(`SELECT ID linha, EMPRESA_ID empresa, INTEGRAR_PRECODE integrar, PRECODE_ATIVO ativo, SALDO_DISPONIVEL_PRECODE saldo, VALOR_SALDO_FIXO_PRECODE saldo_fixo,
		SINCRONIZAR_ESTOQUE_PRECODE sincronizar, PRAZO_ADICIONAL prazo_adicional, TIPO_ESTOQUE_PRECODE tipo_estoque${tipo === 'grade' ? ', CODIGO_AGRUPADOR_PRECODE_ID agrupador' : ''}
		FROM ${b.PUB()}.${t.filial} WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:lista) ORDER BY ID DESC`, p, tr);
	// Linha repetida: vale a primeira, como no desktop
	for (const { empresa, ...l } of linhas) {
		const v = mapa.get(Number(empresa));
		for (const [k, valor] of Object.entries(l)) v[k] = typeof PADRAO[k] === 'number' || k === 'linha' ? Number(valor) || 0 : valor || PADRAO[k];
	}
	for (const c of await b.consultar(`SELECT EMPRESA_ID empresa, TRIM(PRECODE_ID) codigo FROM ${b.PUB()}.${t.ids} WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:lista) ORDER BY ID`, p, tr)) if (c.codigo) mapa.get(Number(c.empresa)).codigos.push(c.codigo);
	for (const c of await b.consultar(`SELECT EMPRESA_ID empresa, CENTRO_DISTRIBUICAO_ID centro FROM ${b.PUB()}.${t.centros} WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:lista) ORDER BY ID`, p, tr)) mapa.get(Number(c.empresa)).centros.push(Number(c.centro) || 0);
	return mapa;
}

/** Junta o que veio da tela ao que está gravado e confere. Pura. Devolve { valores: Map(empresa → valores), erros }. */
function validar(corpo, atuais, centros, tipo) {
	const erros = [];
	const valores = new Map();
	const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : [];
	if (!lista.length) erros.push('Informe as empresas.');
	for (const e of lista) {
		const empresa = Number(e && e.empresa) || 0;
		const atual = atuais.get(empresa);
		if (!atual || valores.has(empresa)) { erros.push(`Empresa ${empresa || ''}: ${atual ? 'repetida na lista' : 'sem a Integração Precode ativa ou não liberada para você'}.`); continue; }
		const erro = (m) => erros.push(`Empresa ${empresa}: ${m}.`);
		const v = { ...atual };
		for (const [campo, [opcoes, nome]] of Object.entries(LISTAS)) {
			if (e[campo] === undefined) continue;
			if (Object.prototype.hasOwnProperty.call(opcoes, e[campo])) v[campo] = e[campo]; else erro(`${nome} inválido`);
		}
		if (e.saldo_fixo !== undefined) {
			v.saldo_fixo = Number(e.saldo_fixo);
			if (!(v.saldo_fixo >= 0 && v.saldo_fixo < 1e8)) erro('o saldo fixo deve ser zero ou maior');
		}
		if (e.prazo_adicional !== undefined) {
			v.prazo_adicional = Number(e.prazo_adicional);
			if (!Number.isInteger(v.prazo_adicional) || v.prazo_adicional < 0 || v.prazo_adicional > 999) erro('o prazo adicional deve ser um número de dias de 0 a 999');
		}
		if (tipo === 'grade' && e.agrupador !== undefined) {
			v.agrupador = texto(e.agrupador);
			if (v.agrupador.length > LIMITE_CODIGO) erro(`o código agrupador passa de ${LIMITE_CODIGO} caracteres`);
		}
		if (e.codigos !== undefined) {
			v.codigos = semRepetir((Array.isArray(e.codigos) ? e.codigos : []).map(texto));
			v.codigos.filter((c) => c.length > LIMITE_CODIGO).forEach((c) => erro(`o código ${c} passa de ${LIMITE_CODIGO} caracteres`));
			if (v.codigos.length > MAX_CODIGOS) erro(`no máximo ${MAX_CODIGOS} códigos`);
		}
		if (e.centros !== undefined) {
			v.centros = [...new Set((Array.isArray(e.centros) ? e.centros : []).map(Number))];
			// Um centro inativado depois de gravado pode continuar
			if (v.centros.some((c) => !centros.includes(c) && !atual.centros.includes(c))) erro('centro de distribuição não encontrado ou inativo');
		}
		valores.set(empresa, v);
	}
	return { valores, erros };
}

/** Sem vazios nem repetidos (o índice do banco não diferencia maiúsculas). */
function semRepetir(codigos) {
	return codigos.filter((c, i) => c && codigos.findIndex((x) => x.toLowerCase() === c.toLowerCase()) === i);
}

const mesma = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);

async function trocarLista(tabela, coluna, campo, id, empresa, itens, tr) {
	await b.executar(`DELETE FROM ${b.PUB()}.${tabela} WHERE ${coluna} = :id AND EMPRESA_ID = :empresa`, { id, empresa }, tr);
	if (itens.length) await b.executar(`INSERT INTO ${b.PUB()}.${tabela} (${coluna}, EMPRESA_ID, ${campo}) VALUES ${itens.map((_, i) => `(:id, :empresa, :i${i})`).join(', ')}`, { id, empresa, ...Object.fromEntries(itens.map((x, i) => [`i${i}`, String(x)])) }, tr);
}

/** Grava a configuração do registro numa empresa e, se o "ativo no painel" mudou, a pendência de situação (o desktop envia). */
async function gravarUm(tipo, id, empresa, atual, novo, tr) {
	const t = tipoDe(tipo);
	const p = { id, empresa, ...novo };
	const campos = { INTEGRAR_PRECODE: ':integrar', PRECODE_ATIVO: ':ativo', SALDO_DISPONIVEL_PRECODE: ':saldo', VALOR_SALDO_FIXO_PRECODE: ':saldo_fixo', SINCRONIZAR_ESTOQUE_PRECODE: ':sincronizar', PRAZO_ADICIONAL: ':prazo_adicional', TIPO_ESTOQUE_PRECODE: ':tipo_estoque', ...(tipo === 'grade' ? { CODIGO_AGRUPADOR_PRECODE_ID: ':agrupador' } : {}) };
	if (atual.linha) await b.executar(`UPDATE ${b.PUB()}.${t.filial} SET ${Object.entries(campos).map(([c, v]) => `${c} = ${v}`).join(', ')} WHERE ID = :linha`, { ...p, linha: atual.linha }, tr);
	else await b.executar(`INSERT INTO ${b.PUB()}.${t.filial} (${t.coluna}, EMPRESA_ID, ${Object.keys(campos).join(', ')}) VALUES (:id, :empresa, ${Object.values(campos).join(', ')})`, p, tr);
	if (!mesma(atual.codigos, novo.codigos)) await trocarLista(t.ids, t.coluna, 'PRECODE_ID', id, empresa, novo.codigos, tr);
	if (!mesma(atual.centros, novo.centros)) await trocarLista(t.centros, t.coluna, 'CENTRO_DISTRIBUICAO_ID', id, empresa, novo.centros, tr);
	if (atual.ativo !== novo.ativo) {
		const [objeto, prioridade] = t.status;
		await b.executar(`INSERT INTO ${b.PRI()}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
			VALUES (:id, '${objeto}', 'PRECODE', NOW(), :empresa, ${prioridade}, '', 0, '') ON DUPLICATE KEY UPDATE DATA_CADASTRO = NOW()`, { id, empresa }, tr);
	}
}

/** SKU do próprio produto, conforme o vínculo da empresa (entra junto com os códigos da grade, como no desktop). */
const skuProprio = (p, vinculo) => texto(vinculo === 'IDENTIFICACAO_1' ? p.num_original : vinculo === 'IDENTIFICACAO_2' ? p.outro_cod : p.codigo).slice(0, LIMITE_CODIGO);

/** Leva a configuração da grade aos produtos dela; os códigos só quando mudaram. Devolve quantos produtos. */
async function aplicarAosProdutos(grade, atuais, valores, configuradas, tr) {
	const produtos = await b.consultar(`SELECT CODIGO codigo, TRIM(IFNULL(NUM_ORIGINAL, '')) num_original, TRIM(IFNULL(OUTRO_COD, '')) outro_cod FROM ${b.PUB()}.cad_prod WHERE GRADE = :grade ORDER BY CODIGO`, { grade }, tr);
	for (const p of produtos) {
		const doProduto = await ler('produto', Number(p.codigo), [...valores.keys()], tr);
		for (const [empresa, v] of valores) {
			const atual = doProduto.get(empresa);
			const mudou = !mesma(atuais.get(empresa).codigos, v.codigos);
			const vinculo = (configuradas.find((e) => Number(e.filial) === empresa) || {}).vinculo_sku;
			const codigos = mudou ? semRepetir([...v.codigos, skuProprio(p, vinculo)]) : atual.codigos;
			await gravarUm('produto', Number(p.codigo), empresa, atual, { ...v, codigos, centros: v.centros }, tr);
		}
	}
	return produtos.length;
}

const ROTULOS = { integrar: 'integrar', ativo: 'ativo no painel', saldo: 'saldo disponível', saldo_fixo: 'saldo fixo', sincronizar: 'estoque enviado', prazo_adicional: 'prazo adicional', tipo_estoque: 'tipo de estoque', agrupador: 'código agrupador', codigos: 'códigos', centros: 'centros de distribuição' };

/** Valores e rótulos para o histórico do registro. Pura. */
function paraLog(mapa, centros) {
	const valores = {};
	const rotulos = {};
	for (const [empresa, v] of mapa) {
		for (const [campo, rotulo] of Object.entries(ROTULOS)) {
			const chave = `precode${empresa}_${campo}`;
			const valor = v[campo];
			valores[chave] = LISTAS[campo] ? LISTAS[campo][0][valor] || valor
				: campo === 'centros' ? valor.map((c) => (centros.find((x) => Number(x.id) === c) || { nome: c }).nome).join(', ')
					: Array.isArray(valor) ? valor.join(', ') : valor;
			rotulos[chave] = `Precode (empresa ${empresa}): ${rotulo}`;
		}
	}
	return { valores, rotulos };
}

async function abrir(tipo, id, ctx) {
	const reg = await registro(tipo, id);
	const lista = await empresas.ativas(ctx);
	const extras = lista.length ? await b.consultar(`SELECT FILIAL filial, IFNULL(INTEGRAR_ESTOQUE_PRECODE_V3, 'N') v3, IFNULL(INTEGRAR_TIPO_ESTOQUE_PRECODE, 'N') tipo FROM ${b.PRI()}.empresas WHERE FILIAL IN (:f)`, { f: lista.map((e) => Number(e.filial)) }) : [];
	const mapa = await ler(tipo, reg.codigo, lista.map((e) => Number(e.filial)));
	return {
		tipo, ...reg, centros: await centrosAtivos(), opcoes: { saldo: SALDOS, sincronizar: SINCRONIZAR, tipo_estoque: TIPOS_ESTOQUE },
		empresas: lista.map((e) => {
			const { linha, ...v } = mapa.get(Number(e.filial)); // eslint-disable-line no-unused-vars
			const x = extras.find((y) => Number(y.filial) === Number(e.filial)) || {};
			return { empresa: Number(e.filial), nome: e.nome || '', usa_prazo: x.v3 === 'S' || x.tipo === 'S', usa_tipo_estoque: x.tipo === 'S', ...v };
		}),
	};
}

/** Grava o corpo { empresas: [...], aplicar_produtos }. Devolve { registro, antes, depois, produtos, centros }. */
async function gravar(tipo, id, corpo, ctx) {
	const reg = await registro(tipo, id);
	const lista = await empresas.ativas(ctx);
	if (!lista.length) throw new ErroBaixa(409, 'Nenhuma empresa liberada para você tem a Integração Precode ativa.');
	const centros = await centrosAtivos();
	return b.emTransacao(null, async (tr) => {
		// O registro travado evita duas linhas da mesma empresa quando duas pessoas gravam juntas
		await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.${tipoDe(tipo).origem} WHERE CODIGO = :id FOR UPDATE`, { id: reg.codigo }, tr);
		const atuais = await ler(tipo, reg.codigo, lista.map((e) => Number(e.filial)), tr);
		const { valores, erros } = validar(corpo, atuais, centros.map((c) => Number(c.id)), tipo);
		if (erros.length) throw new ErroBaixa(422, erros.join('<br>'), erros);
		for (const [empresa, v] of valores) await gravarUm(tipo, reg.codigo, empresa, atuais.get(empresa), v, tr);
		const produtos = tipo === 'grade' && corpo.aplicar_produtos === 'S' ? await aplicarAosProdutos(reg.codigo, atuais, valores, lista, tr) : 0;
		return { registro: reg, antes: new Map([...valores.keys()].map((e) => [e, atuais.get(e)])), depois: valores, produtos, centros };
	});
}

module.exports = { TIPOS, registro, abrir, gravar, validar, paraLog, skuProprio, PADRAO };
