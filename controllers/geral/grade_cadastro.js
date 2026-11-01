const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const Produto = require('../compra/produto_cadastro');
const servicoPrecos = require('../../services/precos');

/*
 * Cadastro de grades: o modelo (grades) com os dados comuns, as unidades (unid_grade) e os preços (grade_tabprecos),
 * e as variações. Cada variação é um produto (cad_prod.GRADE) com o valor de cada característica em itens_grade
 * (ex.: COR = AZUL, TAMANHO = M). Tudo é gravado numa transação: os dados comuns, as unidades e os preços
 * alterados na grade são copiados para os produtos das variações.
 */

const { consultar, executar, inserir, numero, texto, montarUnidades, montarPrecos, gravarUnidades, gravarPrecos, hoje, USOS } = Produto.interno;

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Produtos > Grades > 300 - Cadastro
const PERMISSAO = { novo: '300.02', alterar: '300.03', excluir: '300.04' };
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; Grades &gt; 300 - Cadastro';

// Campos da grade: nome -> coluna em grades e em cad_prod (copiados para as variações)
const CAMPOS = {
	descricao: { grade: 'DESCRICAO', produto: null, tipo: 'texto', max: 150 },
	descr_reduz: { grade: 'DESCR_REDUZ', produto: 'DESCR_REDUZ', tipo: 'texto', max: 60 },
	num_original: { grade: 'NUM_ORIGINAL', produto: 'NUM_ORIGINAL', tipo: 'texto', max: 20 },
	outro_cod: { grade: 'OUTRO_COD', produto: 'OUTRO_COD', tipo: 'texto', max: 20 },
	tipo: { grade: 'TIPO', produto: 'TIPO', tipo: 'inteiro' },
	ativo: { grade: 'ATIVO', produto: null, tipo: 'sn', padrao: 'S' },
	grupo: { grade: 'GRUPO', produto: 'GRUPO', tipo: 'inteiro' },
	subgrupo: { grade: 'SUBGRUPO', produto: 'SUBGRUPO', tipo: 'inteiro' },
	marca: { grade: 'MARCA', produto: 'MARCA', tipo: 'inteiro' },
	categoria: { grade: 'CATEGORIA', produto: 'CATEGORIA', tipo: 'inteiro' },
	class_fiscal: { grade: 'CLASS_FISCAL', produto: 'CLASS_FISCAL', tipo: 'inteiro' },
	origem: { grade: 'ORIGEM', produto: 'ORIGEM', tipo: 'texto', max: 1 },
	produto_sem_gtin: { grade: 'PRODUTO_SEM_GTIN', produto: 'PRODUTO_SEM_GTIN', tipo: 'sn', padrao: 'N' },
	mov_saldo: { grade: 'MOV_SALDO', produto: 'MOV_SALDO', tipo: 'sn', padrao: 'S' },
	contr_lote_serie: { grade: 'CONTR_LOTE_SERIE', produto: 'CONTR_LOTE_SERIE', tipo: 'sn', padrao: 'N' },
	carac_descr: { grade: 'CARAC_DESCR', produto: 'CARAC_DESCR', tipo: 'lista', opcoes: ['C', 'I', 'N'], padrao: 'C' },
	estoque_min: { grade: 'ESTOQUE_MIN', produto: 'ESTOQUE_MIN', tipo: 'decimal' },
	estoque_max: { grade: 'ESTOQUE_MAX', produto: 'ESTOQUE_MAX', tipo: 'decimal' },
	peso: { grade: 'peso', produto: 'peso', tipo: 'decimal' },
	cm_cubico: { grade: 'cm_cubico', produto: 'cm_cubico', tipo: 'decimal' },
	volumes: { grade: 'VOLUMES', produto: 'VOLUMES', tipo: 'decimal' },
	garantia: { grade: 'GARANTIA', produto: 'GARANTIA', tipo: 'inteiro' },
	msg_produto: { grade: 'MSG_PRODUTO', produto: 'MSG_PRODUTO', tipo: 'texto', max: 255 },
	observacoes: { grade: 'OBSERVACOES1', produto: 'OBSERVACOES1', tipo: 'texto', max: 65000 },
	descricao_ecommerce: { grade: 'DESCRICAO_ECOMMERCE', produto: 'DESCRICAO_ECOMMERCE', tipo: 'texto', max: 200 },
	informacao_html: { grade: 'INFORMACAO_HTML', produto: 'INFORMACAO_HTML', tipo: 'texto', max: 65000 },
};
const ROTULOS = {
	descricao: 'Descrição', descr_reduz: 'Descrição reduzida', num_original: 'Referência', outro_cod: 'Outro código', tipo: 'Tipo', ativo: 'Situação',
	grupo: 'Grupo', subgrupo: 'Subgrupo', marca: 'Marca', categoria: 'Categoria', class_fiscal: 'Classificação fiscal (NCM)', origem: 'Origem',
	produto_sem_gtin: 'Sem GTIN na NF-e', mov_saldo: 'Movimenta estoque', contr_lote_serie: 'Controla lote/série', carac_descr: 'Características na descrição',
	estoque_min: 'Estoque mínimo', estoque_max: 'Estoque máximo', peso: 'Peso (kg)', cm_cubico: 'Volume (cm³)', volumes: 'Volumes', garantia: 'Garantia (meses)',
	msg_produto: 'Mensagem ao vender', observacoes: 'Observações', descricao_ecommerce: 'Descrição para e-commerce', informacao_html: 'Informações (HTML)',
	unidades: 'Unidades', precos: 'Preços', variacoes: 'Variações',
};
const LOG = { tabela: 'grades', entidade: 'Grade de produtos', rotulos: ROTULOS };
const TIPOS = { 1: 'Produto para revenda', 7: 'Produto acabado' };
const CARAC_DESCR = { C: 'Na descrição do produto', I: 'Só nas impressões', N: 'Não incluir' };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} grades.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

// ---------- Leitura ----------

const ORDENACOES = { codigo: 'g.CODIGO', descricao: 'TRIM(g.DESCRICAO)', num_original: 'g.NUM_ORIGINAL', grupo_nome: 'gr.NOME', marca_nome: 'm.DESCRICAO', qtd_variacoes: 'qtd_variacoes', preco: 'preco', ativo: 'g.ATIVO' };

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];
		const repl = {};
		const busca = texto(q.texto);
		if (busca) {
			busca.replace(/"/g, '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
				repl['t' + i] = `%${palavra}%`;
				const porCodigo = /^\d+$/.test(palavra) ? ` OR g.CODIGO = :c${i}` : '';
				if (porCodigo) repl['c' + i] = Number(helper.verificarDecodificarPk(palavra));
				where.push(`(g.DESCRICAO LIKE :t${i} OR g.DESCR_REDUZ LIKE :t${i} OR g.NUM_ORIGINAL LIKE :t${i} OR m.DESCRICAO LIKE :t${i}${porCodigo})`);
			});
		}
		if (['S', 'N'].includes(q.ativo)) { where.push('g.ATIVO = :ativo'); repl.ativo = q.ativo; }
		for (const campo of ['grupo', 'marca']) {
			if (q[campo] !== undefined && q[campo] !== '') { where.push(`g.${campo.toUpperCase()} = :${campo}`); repl[campo] = Number(q[campo]) || 0; }
		}
		const sqlWhere = where.length ? ' WHERE ' + where.join(' AND ') : '';
		let order = 'TRIM(g.DESCRICAO) ASC, g.CODIGO';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida && ORDENACOES[pedida.campo]) order = `${ORDENACOES[pedida.campo]} ${String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, g.CODIGO`;
		} catch (e) { /* ordem inválida: usa a padrão */ }
		let limite = '';
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			limite = ' LIMIT :limit OFFSET :offset';
			repl.limit = limit;
			repl.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}
		const de = 'FROM grades g LEFT JOIN cad_pgru gr ON gr.CODIGO = g.GRUPO LEFT JOIN subgrupos s ON s.COD_GRUPO = g.GRUPO AND s.CODIGO = g.SUBGRUPO LEFT JOIN cad_pmar m ON m.CODIGO = g.MARCA AND g.MARCA <> 0';
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${de}${sqlWhere}`, repl);
		const data = await consultar(`
			SELECT g.CODIGO codigo, g.DESCRICAO descricao, g.NUM_ORIGINAL num_original, g.ATIVO ativo, g.TIPO tipo,
				gr.NOME grupo_nome, s.DESCRICAO subgrupo_nome, m.DESCRICAO marca_nome,
				(SELECT COUNT(*) FROM cad_prod p WHERE p.GRADE = g.CODIGO) qtd_variacoes,
				(SELECT COUNT(*) FROM cad_prod p WHERE p.GRADE = g.CODIGO AND p.ATIVO = 'S') qtd_ativas,
				(SELECT GROUP_CONCAT(DISTINCT c.DESCRICAO ORDER BY c.ORDEM, c.DESCRICAO SEPARATOR ' x ') FROM itens_grade i JOIN carac_grade c ON c.CODIGO = i.CARAC WHERE i.GRADE = g.CODIGO) eixos,
				(SELECT t.PRECO FROM grade_tabprecos t JOIN tab_precos tp ON tp.CODIGO = t.TABELA AND tp.PADRAO = 'S' WHERE t.GRADE = g.CODIGO LIMIT 1) preco
			${de}${sqlWhere} ORDER BY ${order}${limite}`, repl);
		res.json({ total, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

async function lerGrade(codigo, transaction) {
	const colunas = Object.entries(CAMPOS).map(([nome, c]) => `g.\`${c.grade}\` \`${nome}\``).join(', ');
	const [grade] = await consultar(`
		SELECT g.CODIGO codigo, ${colunas}, g.DATA_CADASTRO data_cadastro,
			gr.NOME grupo_nome, s.DESCRICAO subgrupo_nome, m.DESCRICAO marca_nome, c.DESCRICAO categoria_nome,
			cf.NCM ncm, cf.DESCRICAO class_fiscal_descricao
		FROM grades g
		LEFT JOIN cad_pgru gr ON gr.CODIGO = g.GRUPO
		LEFT JOIN subgrupos s ON s.COD_GRUPO = g.GRUPO AND s.CODIGO = g.SUBGRUPO
		LEFT JOIN cad_pmar m ON m.CODIGO = g.MARCA AND g.MARCA <> 0
		LEFT JOIN cad_categ c ON c.CODIGO = g.CATEGORIA AND g.CATEGORIA <> 0
		LEFT JOIN class_fiscal cf ON cf.CODIGO = g.CLASS_FISCAL
		WHERE g.CODIGO = :codigo`, { codigo }, transaction);
	if (!grade) return null;
	for (const campo of ['observacoes', 'informacao_html']) {
		if (Buffer.isBuffer(grade[campo])) grade[campo] = grade[campo].toString('latin1');
	}
	grade.unidades = await consultar(`
		SELECT u.CODIGO codigo, u.ITEM item, u.CODUNID codunid, u.SIGLA sigla, u.DESCRICAO descricao, u.FRACIONAVEL fracionavel,
			u.FATOR_QTDE fator_qtde, u.FATOR_VAL fator_val, u.PADR_ENT padr_ent, u.PADR_SAI padr_sai, u.CODIGO_BARRAS codigo_barras
		FROM unid_grade u WHERE u.GRADE = :codigo ORDER BY u.ITEM`, { codigo }, transaction);
	grade.precos = await consultar(`
		SELECT tp.CODIGO tabela, tp.DESCRICAO tabela_nome, tp.PADRAO padrao, t.CODIGO codigo, t.PRECO preco, t.PROMOCAO promocao, t.VALID_PROM valid_prom
		FROM tab_precos tp
		LEFT JOIN grade_tabprecos t ON t.TABELA = tp.CODIGO AND t.GRADE = :codigo AND t.LIG_PROD_REFERENCIA = 0
		WHERE tp.ATIVO = 'S' OR t.CODIGO IS NOT NULL
		ORDER BY tp.PADRAO = 'S' DESC, tp.DESCRICAO`, { codigo }, transaction);
	grade.precos.forEach((p) => { if (!Produto.interno.dataValida(p.valid_prom)) p.valid_prom = null; });
	// Variações: os produtos da grade com o valor de cada característica
	const itens = await consultar(`
		SELECT i.PRODUTO produto, i.CARAC carac, i.VALOR valor, c.DESCRICAO carac_nome, c.ORDEM ordem
		FROM itens_grade i LEFT JOIN carac_grade c ON c.CODIGO = i.CARAC WHERE i.GRADE = :codigo`, { codigo }, transaction);
	const produtos = await consultar(`
		SELECT p.CODIGO produto, p.DESCRICAO descricao, p.NUM_FABRICANTE num_fabricante, p.ATIVO ativo,
			(SELECT SUM(e.ESTOQUE) FROM ${PRINCIPAL}.prod_setor e WHERE e.PRODUTO = p.CODIGO) estoque
		FROM cad_prod p WHERE p.GRADE = :codigo ORDER BY p.CODIGO`, { codigo }, transaction);
	const eixos = [];
	itens.forEach((i) => { if (!eixos.some((e) => e.carac === i.carac)) eixos.push({ carac: i.carac, descricao: i.carac_nome || `Característica ${i.carac}`, ordem: i.ordem }); });
	eixos.sort((a, b) => (a.ordem ?? 9999) - (b.ordem ?? 9999) || String(a.descricao).localeCompare(String(b.descricao)));
	grade.eixos = eixos;
	grade.variacoes = produtos.map((p) => ({
		...p,
		valores: Object.fromEntries(itens.filter((i) => i.produto === p.produto).map((i) => [i.carac, i.valor])),
	}));
	return grade;
}

module.exports.read = async function (req, res) {
	try {
		const grade = await lerGrade(Number(helper.verificarDecodificarPk(req.params.id)) || 0);
		if (!grade) return res.status(404).json({ message: 'Grade não encontrada.' });
		res.json(grade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// ---------- Validação ----------

async function existe(sql, repl) {
	return (await consultar(sql, repl)).length > 0;
}

async function montarGrade(body) {
	const dados = {};
	const problemas = [];
	for (const [nome, c] of Object.entries(CAMPOS)) {
		const valor = body[nome];
		if (c.tipo === 'texto') {
			const v = texto(valor);
			if (v.length > c.max) problemas.push(`${ROTULOS[nome]}: até ${c.max} caracteres`);
			dados[nome] = v;
		} else if (c.tipo === 'sn') {
			dados[nome] = ['S', 'N'].includes(valor) ? valor : c.padrao;
		} else if (c.tipo === 'lista') {
			dados[nome] = c.opcoes.includes(valor) ? valor : c.padrao;
		} else {
			const n = numero(valor);
			if (Number.isNaN(n) || n < 0) problemas.push(`${ROTULOS[nome]}: valor inválido`);
			dados[nome] = c.tipo === 'inteiro' ? Math.trunc(n || 0) : (n || 0);
		}
	}
	if (!dados.descricao) problemas.push('Informe a descrição');
	if (body.tipo === undefined || body.tipo === '' || body.tipo === null || dados.tipo > 11) problemas.push('Informe o tipo dos produtos');
	if (!dados.grupo) problemas.push('Informe o grupo');
	else if (!await existe('SELECT 1 FROM cad_pgru WHERE CODIGO = :grupo', dados)) problemas.push(`Grupo ${dados.grupo} não encontrado`);
	if (dados.subgrupo && !await existe('SELECT 1 FROM subgrupos WHERE COD_GRUPO = :grupo AND CODIGO = :subgrupo', dados)) problemas.push(`O subgrupo ${dados.subgrupo} não pertence ao grupo informado`);
	if (dados.marca && !await existe('SELECT 1 FROM cad_pmar WHERE CODIGO = :marca', dados)) problemas.push(`Marca ${dados.marca} não encontrada`);
	if (dados.categoria && !await existe('SELECT 1 FROM cad_categ WHERE CODIGO = :categoria', dados)) problemas.push(`Categoria ${dados.categoria} não encontrada`);
	if (!dados.class_fiscal) problemas.push('Informe a classificação fiscal (NCM)');
	else if (!await existe('SELECT 1 FROM class_fiscal WHERE CODIGO = :class_fiscal', dados)) problemas.push(`Classificação fiscal ${dados.class_fiscal} não encontrada`);
	if (!/^[0-8]$/.test(dados.origem || '0')) problemas.push('Origem: informe um código de 0 a 8');
	if (!dados.origem) dados.origem = '0';
	if (dados.estoque_max && dados.estoque_min > dados.estoque_max) problemas.push('O estoque mínimo é maior que o máximo');
	return { dados, problemas };
}

/** Variações: cada uma com um valor por eixo, sem combinação repetida e com código de barras único. */
async function montarVariacoes(body, codigoGrade, problemas) {
	const eixos = (Array.isArray(body.eixos) ? body.eixos : []).map(Number).filter(Boolean);
	if (!eixos.length) problemas.push('Escolha ao menos uma característica (ex.: cor, tamanho)');
	const caracs = eixos.length ? await consultar('SELECT CODIGO codigo, DESCRICAO descricao FROM carac_grade WHERE CODIGO IN (:eixos)', { eixos }) : [];
	eixos.filter((e) => !caracs.some((c) => c.codigo === e)).forEach((e) => problemas.push(`Característica ${e} não encontrada`));
	const valoresValidos = eixos.length ? await consultar('SELECT CARAC carac, VALOR valor FROM itens_carac WHERE CARAC IN (:eixos)', { eixos }) : [];

	const lista = Array.isArray(body.variacoes) ? body.variacoes : [];
	if (!lista.length) problemas.push('Gere ao menos uma variação');
	const vistas = new Set();
	const variacoes = [];
	for (const [i, v] of lista.entries()) {
		const valores = {};
		for (const e of eixos) {
			// O valor da variação é gravado como está na característica (sem diferenciar maiúsculas de minúsculas ao conferir)
			const digitado = texto(v.valores && v.valores[e]);
			const valido = valoresValidos.find((x) => x.carac === e && String(x.valor).trim().toUpperCase() === digitado.toUpperCase());
			const valor = valido ? String(valido.valor).trim() : digitado;
			const carac = caracs.find((c) => c.codigo === e);
			if (!valor) problemas.push(`Variação ${i + 1}: informe ${carac ? carac.descricao : 'o valor'}`);
			else if (!valido) problemas.push(`Variação ${i + 1}: o valor ${valor} não existe em ${carac ? carac.descricao : 'a característica'}`);
			valores[e] = valor;
		}
		const chave = eixos.map((e) => valores[e]).join(' / ');
		if (vistas.has(chave.toUpperCase())) problemas.push(`Variação repetida: ${chave}`);
		vistas.add(chave.toUpperCase());
		const barras = texto(v.num_fabricante);
		if (barras.length > 80) problemas.push(`Variação ${chave}: código de barras com até 80 caracteres`);
		variacoes.push({ produto: Number(v.produto) || 0, valores, chave, num_fabricante: barras, ativo: v.ativo === 'N' ? 'N' : 'S' });
	}
	// Código de barras: único entre as variações e sem repetir o de outro produto (os repetidos antigos ficam)
	const barras = variacoes.filter((v) => v.num_fabricante);
	barras.forEach((v, i) => { if (barras.findIndex((x) => x.num_fabricante === v.num_fabricante) !== i) problemas.push(`Código de barras ${v.num_fabricante} repetido nas variações`); });
	for (const v of barras) {
		const [outro] = await consultar('SELECT CODIGO codigo, DESCRICAO descricao, NUM_FABRICANTE num FROM cad_prod WHERE NUM_FABRICANTE = :num AND CODIGO <> :produto AND (GRADE <> :grade OR :grade = 0) LIMIT 1', { num: v.num_fabricante, produto: v.produto, grade: codigoGrade || 0 });
		const [antigo] = v.produto ? await consultar('SELECT NUM_FABRICANTE num FROM cad_prod WHERE CODIGO = :produto', v) : [null];
		if (outro && (!antigo || antigo.num !== v.num_fabricante)) problemas.push(`O código de barras ${v.num_fabricante} já é usado no produto ${outro.codigo} - ${outro.descricao}`);
	}
	return { eixos, caracs, variacoes };
}

// ---------- Gravação ----------

/** Descrição do produto da variação: a da grade com os valores, quando a grade inclui as características na descrição. */
function descricaoVariacao(grade, variacao, eixos) {
	const base = grade.descricao;
	if (grade.carac_descr !== 'C') return base.slice(0, 150);
	return `${base} ${eixos.map((e) => variacao.valores[e]).join(' ')}`.trim().slice(0, 150);
}

async function gravarGrade(codigo, dados, transaction) {
	const campos = Object.keys(CAMPOS);
	if (codigo) {
		await executar(`UPDATE grades SET ${campos.map((c) => '`' + CAMPOS[c].grade + '` = :' + c).join(', ')}, DATA_RECADASTRO = :data WHERE CODIGO = :codigo`, { ...dados, data: hoje(), codigo }, transaction);
		return codigo;
	}
	return inserir(`INSERT INTO grades (${campos.map((c) => '`' + CAMPOS[c].grade + '`').join(', ')}, APLICACAO, DATA_CADASTRO, DATA_LANCAMENTO, DATA_RECADASTRO)
		VALUES (${campos.map((c) => ':' + c).join(', ')}, '', :data, :data, :data)`, { ...dados, data: hoje() }, transaction);
}

async function gravarUnidadesGrade(grade, unidades, transaction) {
	await executar('DELETE FROM unid_grade WHERE GRADE = :grade', { grade }, transaction);
	for (const [i, u] of unidades.entries()) {
		await executar(`INSERT INTO unid_grade (GRADE, ITEM, CODUNID, SIGLA, DESCRICAO, FRACIONAVEL, FATOR_QTDE, FATOR_VAL, PADR_ENT, PADR_SAI, CODIGO_BARRAS)
			VALUES (:grade, :item, :codunid, :sigla, :descricao, :fracionavel, :fator_qtde, :fator_val, :padr_ent, :padr_sai, :codigo_barras)`,
			{ ...u, grade, item: i + 1, sigla: u.sigla.slice(0, 3) }, transaction);
	}
}

async function gravarPrecosGrade(grade, precos, transaction) {
	const tabelas = await consultar("SELECT CODIGO codigo, PADRAO padrao FROM tab_precos WHERE ATIVO = 'S'", {}, transaction);
	for (const p of precos) {
		const tabela = tabelas.find((t) => Number(t.codigo) === p.tabela);
		if (!tabela) continue;
		const [atual] = await consultar('SELECT CODIGO codigo FROM grade_tabprecos WHERE TABELA = :tabela AND GRADE = :grade AND LIG_PROD_REFERENCIA = 0', { tabela: p.tabela, grade }, transaction);
		await servicoPrecos.gravarPrecoGrade({
			grade, tabela: p.tabela, preco: p.preco, promocao: p.promocao, validProm: p.valid_prom,
			codigo: atual ? atual.codigo : null, criar: p.preco > 0 || p.promocao > 0 || tabela.padrao === 'S',
		}, { transaction });
	}
}

/** Unidades da grade num produto: atualiza a do mesmo cadastro de unidade, inclui as novas e remove as que saíram. */
async function unidadesNoProduto(produto, unidades, transaction) {
	const atuais = await consultar('SELECT CODIGO codigo, CODUNID codunid FROM unid_prod WHERE PRODUTO = :produto', { produto }, transaction);
	const lista = unidades.map((u) => {
		const atual = atuais.find((a) => Number(a.codunid) === Number(u.codunid));
		return { ...u, codigo: atual ? atual.codigo : 0, sigla_unidade_tributaria: '', conversao_unidade_tributaria: 0 };
	});
	// Mantém a unidade tributária já informada no produto
	for (const u of lista.filter((x) => x.codigo)) {
		const [trib] = await consultar('SELECT SIGLA_UNIDADE_TRIBUTARIA s, CONVERSAO_UNIDADE_TRIBUTARIA c FROM unid_prod WHERE CODIGO = :codigo', u, transaction);
		u.sigla_unidade_tributaria = trib ? trib.s : '';
		u.conversao_unidade_tributaria = trib ? trib.c : 0;
	}
	await gravarUnidades(produto, lista, transaction);
}

/** Grava os produtos das variações e copia o que mudou na grade. */
async function gravarVariacoes(grade, dados, eixos, variacoes, { unidades, precos, unidadesMudaram, precosMudaram, camposMudaram }, transaction) {
	const colunas = Object.entries(CAMPOS).filter(([, c]) => c.produto).map(([nome, c]) => ({ nome, coluna: c.produto }));
	const atuais = await consultar('SELECT CODIGO codigo FROM cad_prod WHERE GRADE = :grade', { grade }, transaction);
	const mantidos = new Set(variacoes.map((v) => v.produto).filter(Boolean));

	// Variações retiradas: o produto só sai se não tiver movimento
	for (const r of atuais.filter((a) => !mantidos.has(a.codigo))) {
		const usos = await emUso(USOS().filter((u) => u.nome !== 'grade(s)'), { codigo: r.codigo });
		if (usos.length) throw { status: 409, message: `A variação (produto ${r.codigo}) tem movimento e não pode ser removida: ${usos.join(', ')}. Desmarque "Ativa" para tirá-la de uso.` };
		await executar(`DELETE FROM ${PRINCIPAL}.prod_setor WHERE PRODUTO = :codigo AND ESTOQUE = 0`, r, transaction);
		await servicoPrecos.excluirPrecosProduto(r.codigo, { transaction });
		for (const tabela of ['itens_grade', 'unid_prod', 'carac_prod', 'fotos_prod']) await executar(`DELETE FROM ${tabela} WHERE PRODUTO = :codigo`, r, transaction);
		await executar('DELETE FROM cad_prod WHERE CODIGO = :codigo', r, transaction);
	}

	for (const v of variacoes) {
		const valores = { ...dados, descricao: descricaoVariacao(dados, v, eixos), num_fabricante: v.num_fabricante, ativo: dados.ativo === 'N' ? 'N' : v.ativo, grade };
		if (!v.produto) {
			v.produto = await inserir(`INSERT INTO cad_prod (GRADE, DESCRICAO, NUM_FABRICANTE, ATIVO, ${colunas.map((c) => '`' + c.coluna + '`').join(', ')}, APLICACAO, DATA_CADASTRO, DATA_RECAD, DATA_LANCAMENTO)
				VALUES (:grade, :descricao, :num_fabricante, :ativo, ${colunas.map((c) => ':' + c.nome).join(', ')}, '', :data, :data, :data)`, { ...valores, data: hoje() }, transaction);
			await unidadesNoProduto(v.produto, unidades, transaction);
			await gravarPrecos(v.produto, precos, transaction);
			v.novo = true;
		} else {
			// Campos comuns só são copiados quando mudaram na grade (preserva ajustes feitos no produto)
			const copiar = colunas.filter((c) => camposMudaram.includes(c.nome));
			const sets = ['DESCRICAO = :descricao', 'NUM_FABRICANTE = :num_fabricante', 'ATIVO = :ativo', 'DATA_RECAD = :data', ...copiar.map((c) => '`' + c.coluna + '` = :' + c.nome)];
			await executar(`UPDATE cad_prod SET ${sets.join(', ')} WHERE CODIGO = :produto AND GRADE = :grade`, { ...valores, produto: v.produto, data: hoje() }, transaction);
			if (unidadesMudaram) await unidadesNoProduto(v.produto, unidades, transaction);
			if (precosMudaram.length) await gravarPrecos(v.produto, precos.filter((p) => precosMudaram.includes(p.tabela)), transaction);
		}
		await executar('DELETE FROM itens_grade WHERE GRADE = :grade AND PRODUTO = :produto', { grade, produto: v.produto }, transaction);
		for (const e of eixos) {
			await executar('INSERT INTO itens_grade (GRADE, PRODUTO, CARAC, VALOR) VALUES (:grade, :produto, :carac, :valor)', { grade, produto: v.produto, carac: e, valor: v.valores[e] }, transaction);
		}
	}
}

const resumoUnidades = (lista) => (lista || []).map((u) => `${String(u.sigla).trim()} x${Number(u.fator_qtde)}${u.padr_ent === 'S' ? ' (entrada)' : ''}${u.padr_sai === 'S' ? ' (saída)' : ''}`).join('; ');
const resumoPrecos = (lista) => (lista || []).filter((p) => p.codigo || p.preco).map((p) => `${String(p.tabela_nome || p.nome).trim()}: ${Number(p.preco || 0).toFixed(2)}${Number(p.promocao) > 0 ? ` (promoção ${Number(p.promocao).toFixed(2)} até ${p.valid_prom})` : ''}`).join('; ');

function paraLog(g) {
	if (!g) return null;
	const p = {};
	Object.keys(CAMPOS).forEach((campo) => { p[campo] = g[campo]; });
	const nomeado = (cod, nome) => (Number(cod) ? `${cod} - ${nome || '?'}` : '');
	p.ativo = p.ativo === 'N' ? 'Inativa' : 'Ativa';
	p.tipo = TIPOS[p.tipo] || `Tipo ${p.tipo}`;
	p.carac_descr = CARAC_DESCR[p.carac_descr] || p.carac_descr;
	p.grupo = nomeado(g.grupo, g.grupo_nome);
	p.subgrupo = nomeado(g.subgrupo, g.subgrupo_nome);
	p.marca = nomeado(g.marca, g.marca_nome);
	p.categoria = nomeado(g.categoria, g.categoria_nome);
	p.class_fiscal = g.ncm || nomeado(g.class_fiscal, '');
	p.unidades = resumoUnidades(g.unidades);
	p.precos = resumoPrecos(g.precos);
	p.variacoes = (g.variacoes || []).map((v) => `${v.produto}: ${(g.eixos || []).map((e) => v.valores[e.carac]).join(' / ')}${v.ativo === 'N' ? ' (inativa)' : ''}`).join('; ');
	return p;
}

async function validarTudo(body, codigo) {
	const { dados, problemas } = await montarGrade(body);
	const unidades = await montarUnidades(body.unidades, problemas);
	const precos = montarPrecos(body.precos, problemas) || [];
	const { eixos, variacoes } = await montarVariacoes(body, codigo, problemas);
	return { dados, unidades, precos, eixos, variacoes, problemas };
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.novo, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (300.02)');
	try {
		const { dados, unidades, precos, eixos, variacoes, problemas } = await validarTudo(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });
		const codigo = await publico.transaction(async (transaction) => {
			const id = await gravarGrade(0, dados, transaction);
			await gravarUnidadesGrade(id, unidades, transaction);
			await gravarPrecosGrade(id, precos, transaction);
			await gravarVariacoes(id, dados, eixos, variacoes, { unidades, precos, unidadesMudaram: true, precosMudaram: precos.map((p) => p.tabela), camposMudaram: Object.keys(CAMPOS) }, transaction);
			return id;
		});
		const grade = await lerGrade(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(grade), descricao: grade.descricao });
		res.json(grade);
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar', 'Alterar (300.03)');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	try {
		const antes = await lerGrade(codigo);
		if (!antes) return res.status(404).json({ message: 'Grade não encontrada.' });
		const { dados, unidades, precos, eixos, variacoes, problemas } = await validarTudo(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });

		// O que mudou na grade é copiado para todos os produtos; o resto mantém os ajustes feitos em cada produto
		const igual = (a, b) => (typeof b === 'number' ? Number(a || 0) === b : String(a ?? '') === String(b ?? ''));
		const camposMudaram = Object.keys(CAMPOS).filter((c) => !igual(antes[c], dados[c]));
		const unidadesMudaram = resumoUnidades(antes.unidades) !== resumoUnidades(unidades) || JSON.stringify(antes.unidades.map((u) => [u.codunid, Number(u.fator_val), u.fracionavel, u.codigo_barras || ''])) !== JSON.stringify(unidades.map((u) => [u.codunid, u.fator_val, u.fracionavel, u.codigo_barras || '']));
		const precosMudaram = precos.filter((p) => {
			const a = antes.precos.find((x) => Number(x.tabela) === p.tabela) || {};
			return Number(a.preco || 0) !== p.preco || Number(a.promocao || 0) !== p.promocao || (p.promocao > 0 && String(a.valid_prom) !== p.valid_prom);
		}).map((p) => p.tabela);

		await publico.transaction(async (transaction) => {
			await gravarGrade(codigo, dados, transaction);
			if (unidadesMudaram) await gravarUnidadesGrade(codigo, unidades, transaction);
			await gravarPrecosGrade(codigo, precos, transaction);
			await gravarVariacoes(codigo, dados, eixos, variacoes, { unidades, precos, unidadesMudaram, precosMudaram, camposMudaram }, transaction);
		});
		const depois = await lerGrade(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `Um item removido ainda é usado na tabela ${tabela} do SAX desktop.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.excluir, req.userId)) return semPermissao(res, 'excluir', 'Excluir (300.04)');
	const codigos = String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean);
	try {
		const grades = [];
		for (const codigo of codigos) {
			const g = await lerGrade(codigo);
			if (g) grades.push(g);
		}
		if (!grades.length) return res.status(404).json({ message: 'Grade(s) não encontrada(s).' });
		const bloqueadas = [];
		for (const g of grades) {
			for (const v of g.variacoes) {
				const usos = await emUso(USOS().filter((u) => u.nome !== 'grade(s)'), { codigo: v.produto });
				if (usos.length) { bloqueadas.push(`${g.descricao} (produto ${v.produto}): ${usos.join(', ')}`); break; }
			}
		}
		if (bloqueadas.length) return res.status(409).json({ message: `Grade com produtos movimentados não pode ser excluída; inative a grade. ${bloqueadas.join('; ')}` });
		await publico.transaction(async (transaction) => {
			for (const g of grades) {
				for (const v of g.variacoes) {
					const r = { codigo: v.produto };
					await executar(`DELETE FROM ${PRINCIPAL}.prod_setor WHERE PRODUTO = :codigo AND ESTOQUE = 0`, r, transaction);
					await servicoPrecos.excluirPrecosProduto(v.produto, { transaction });
					for (const tabela of ['unid_prod', 'carac_prod', 'fotos_prod']) await executar(`DELETE FROM ${tabela} WHERE PRODUTO = :codigo`, r, transaction);
				}
				const r = { grade: g.codigo };
				await executar('DELETE FROM itens_grade WHERE GRADE = :grade', r, transaction);
				await executar('DELETE FROM cad_prod WHERE GRADE = :grade', r, transaction);
				await servicoPrecos.excluirPrecosGrade(g.codigo, { transaction });
				for (const tabela of ['unid_grade', 'caracteristicas_grade', 'fotos_grade']) {
					await executar(`DELETE FROM ${tabela} WHERE ${tabela === 'caracteristicas_grade' ? 'GRADE_ID' : 'GRADE'} = :grade`, r, transaction);
				}
				await executar('DELETE FROM grades WHERE CODIGO = :grade', r, transaction);
			}
		});
		for (const g of grades) await auditoria.registrar(req, { ...LOG, registroId: g.codigo, acao: 'E', antes: paraLog(g), descricao: g.descricao });
		res.json({ message: `${grades.length} grade(s) removida(s).` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `A grade não pode ser excluída porque ainda é usada na tabela ${tabela} do SAX desktop; inative a grade.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
