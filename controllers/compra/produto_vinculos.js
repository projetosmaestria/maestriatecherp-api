const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const parametros = require('../../utils/parametros_cliente');
const { PRINCIPAL } = require('../../utils/usos');

/*
 * Partes do cadastro de produtos (tela Produtos do SAX Web) que seguem o cadastro do SAX desktop
 * (Forms And Units/_Shared/CadProdutos.pas) e ficam fora do controller principal (produto_cadastro.js):
 *
 *   regras()                parâmetros que o formulário usa (nível, M.P.T., casas decimais, rótulos, peso, GTIN)
 *   cestsDoNcm()            CEST que valem para o NCM do produto (cad_cest; a NCM da tabela pode ser parcial)
 *   benefícios fiscais      beneficio_fiscal_produto: código cBenef por empresa e CST (é o que a NF-e usa)
 *   fornecedores            principal.for_prod: fornecedor e código do produto no fornecedor
 *   reg. 0205 do SPED       sped_efd.reg205 quando a descrição do produto muda
 */

const SPED = bancoEmpresa.banco('sped_efd');
const SEM_DATA = '1899-12-30';
// CSTs do ICMS da grade de benefício fiscal (colunas CST_xx de beneficio_fiscal_produto), na ordem do desktop
const CSTS = ['00', '10', '20', '30', '40', '41', '50', '51', '60', '61', '70', '90'];

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : null;
};

// ---------- Parâmetros do formulário ----------

/**
 * Regras do cadastro de produtos já interpretadas (parâmetros do sistema e da empresa do login, como o desktop):
 * EXIGIR_NIVEL / níveis ativos, MPT_PADRAO, DECIMAL_PROD_QTDE/UNIT, DESCRICAO_IDENTIFICACAO_1/2,
 * DEFINICAO_KILO_GRAMA e INSERIR_COD_BARRAS_XML (catálogo em utils/parametros_catalogo.js, assunto Produtos).
 */
async function regras(transaction) {
	const [s, e, niveis, nucleo] = await Promise.all([
		parametros.sistema(),
		parametros.empresaDoLogin(),
		consultar("SELECT TRIM(SIGLA) sigla, TRIM(COALESCE(DESCRICAO, '')) descricao, COALESCE(ATIVO, 'S') ativo FROM niveis WHERE TRIM(COALESCE(SIGLA, '')) <> '' ORDER BY SIGLA", {}, transaction).catch(() => []),
		// Campos do núcleo que dependem de script de banco (utils/extensoes_produto.js NUCLEO)
		require('../../utils/extensoes_produto').nucleoAtivo().catch(() => []),
	]);
	const sim = (v) => String(v || '').trim().toUpperCase() === 'S';
	const casas = (v, padrao) => {
		const n = parseInt(v, 10);
		return Number.isInteger(n) && n >= 0 && n <= 7 ? n : padrao;
	};
	const lista = niveis.map((n) => ({ sigla: String(n.sigla).charAt(0), descricao: n.descricao, ativo: n.ativo === 'N' ? 'N' : 'S' }));
	const ativos = lista.filter((n) => n.ativo === 'S');
	const exigirNivel = sim(s.EXIGIR_NIVEL);
	return {
		exigir_nivel: exigirNivel,
		// Como o desktop: o produto novo vem com o primeiro nível ativo, ou sem nível com EXIGIR_NIVEL = S
		nivel_padrao: exigirNivel || !ativos.length ? '' : ativos[0].sigla,
		niveis: lista,
		mov_saldo_padrao: sim(s.MPT_PADRAO) ? 'S' : 'N',
		usar_desc_padrao: 'N',
		tipo_padrao: 8,
		casas_qtde: casas(e && e.DECIMAL_PROD_QTDE, 3),
		casas_unit: casas(e && e.DECIMAL_PROD_UNIT, 4),
		rotulo_identificacao_1: texto(s.DESCRICAO_IDENTIFICACAO_1) || 'Referência',
		rotulo_identificacao_2: texto(s.DESCRICAO_IDENTIFICACAO_2) || 'Outro código',
		peso_unidade: { 1: 'kg', 2: 'g' }[Number(s.DEFINICAO_KILO_GRAMA)] || '',
		validar_gtin: e ? sim(e.INSERIR_COD_BARRAS_XML) : false,
		// Reforma tributária: a marcação aparece só com a coluna na base
		tem_uso_consumo_pessoal: nucleo.includes('uso_consumo_pessoal'),
	};
}

/** GTIN (EAN/UPC) com 8, 12, 13 ou 14 dígitos e o dígito verificador certo (Cad.validaCEAN do desktop). */
function gtinValido(codigo) {
	const d = texto(codigo);
	if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(d)) return false;
	const digitos = d.split('').map(Number);
	const verificador = digitos.pop();
	const soma = digitos.reverse().reduce((t, n, i) => t + n * (i % 2 === 0 ? 3 : 1), 0);
	return (10 - (soma % 10)) % 10 === verificador;
}

/** Empresas (filiais) cadastradas, para a grade de benefício fiscal. */
async function empresas(transaction) {
	return consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) nome,
		COALESCE(ATIVO, 'S') ativo FROM ${PRINCIPAL}.empresas ORDER BY FILIAL`, {}, transaction);
}

// ---------- CEST ----------

/**
 * CEST que valem para o NCM da classificação fiscal: os da Tabela CEST (cad_cest) com a NCM igual ou com a NCM
 * parcial que começa o NCM do produto (como a tela Tabela CEST do SAX Web; o desktop listava só a NCM completa).
 */
async function cestsDoNcm(classFiscal, transaction) {
	const [cf] = await consultar("SELECT REPLACE(REPLACE(REPLACE(NCM, '.', ''), '-', ''), ' ', '') ncm FROM class_fiscal WHERE CODIGO = :codigo", { codigo: Number(classFiscal) || 0 }, transaction);
	const ncm = cf ? texto(cf.ncm) : '';
	if (!ncm) return { ncm: '', lista: [] };
	const lista = await consultar(`SELECT REPLACE(TRIM(c.CEST), '.', '') cest, MAX(TRIM(COALESCE(c.DESCRICAO, ''))) descricao, MAX(c.NCM = :ncm) exato
		FROM cad_cest c WHERE COALESCE(c.NCM, '') <> '' AND :ncm LIKE CONCAT(c.NCM, '%')
		GROUP BY 1 ORDER BY exato DESC, cest`, { ncm }, transaction);
	return { ncm, lista: lista.map((c) => ({ cest: c.cest, descricao: c.descricao, exato: !!Number(c.exato) })) };
}

/**
 * CEST escolhido entre os do NCM (o desktop só oferece a lista do NCM). Só confere quando o CEST ou o NCM mudam:
 * produto com CEST antigo fora da lista continua gravando enquanto não mexer neles.
 */
async function conferirCest(dados, atual, problemas, transaction) {
	const cest = dados.cest && dados.cest !== '0' ? dados.cest : '';
	if (!cest || !/^\d{7}$/.test(cest) || !dados.class_fiscal) return;
	const cestAtual = atual && atual.cest && atual.cest !== '0' ? String(atual.cest) : '';
	if (atual && cestAtual === cest && Number(atual.class_fiscal) === Number(dados.class_fiscal)) return;
	const { ncm, lista } = await cestsDoNcm(dados.class_fiscal, transaction);
	if (!lista.some((c) => c.cest === cest)) {
		problemas.push(`CEST ${cest}: não é um dos CEST do NCM ${ncm || dados.class_fiscal} na Tabela CEST. Escolha um da lista ou deixe sem CEST`);
	}
}

// ---------- Benefício fiscal por empresa e CST ----------

async function lerBeneficios(produto, transaction) {
	const linhas = await consultar(`SELECT b.ID id, TRIM(b.CODIGO_BENEFICIO_FISCAL) codigo, b.EMPRESA_ID empresa,
			COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) empresa_nome,
			${CSTS.map((c) => `b.CST_${c}`).join(', ')}
		FROM beneficio_fiscal_produto b LEFT JOIN ${PRINCIPAL}.empresas e ON e.FILIAL = b.EMPRESA_ID
		WHERE b.PRODUTO_ID = :produto ORDER BY b.ID`, { produto }, transaction);
	return linhas.map((l) => ({
		id: Number(l.id), codigo: l.codigo || '', empresa: Number(l.empresa), empresa_nome: l.empresa_nome || '',
		csts: CSTS.filter((c) => l[`CST_${c}`] === 'S'),
	}));
}

const chaveBeneficio = (b) => `${b.codigo}|${b.empresa}|${[...b.csts].sort().join(',')}`;

/**
 * Valida a grade da tela. Só as linhas novas ou alteradas são conferidas (código de 8 ou 10 letras/números, empresa
 * cadastrada e ao menos um CST), para não travar produtos com linhas antigas fora do padrão. Devolve a lista
 * normalizada e se mudou em relação à gravada.
 */
async function montarBeneficios(lista, atuais, problemas, transaction) {
	if (!Array.isArray(lista)) return { beneficios: null, mudou: false };
	const cadastradas = new Set((await empresas(transaction)).map((e) => Number(e.codigo)));
	const beneficios = lista.map((b, i) => {
		const item = {
			id: Number(b.id) || 0,
			codigo: texto(b.codigo).toUpperCase(),
			empresa: Number(b.empresa) || 0,
			csts: CSTS.filter((c) => Array.isArray(b.csts) && b.csts.map(String).includes(c)),
		};
		const atual = item.id && atuais.find((a) => a.id === item.id);
		if (!atual || chaveBeneficio(atual) !== chaveBeneficio(item)) {
			const linha = `Benefício fiscal ${i + 1}${item.codigo ? ` (${item.codigo})` : ''}`;
			if (!item.codigo) problemas.push(`${linha}: informe o código do benefício (cBenef)`);
			else if (!/^[A-Z0-9]{8}([A-Z0-9]{2})?$/.test(item.codigo)) problemas.push(`${linha}: o código tem 8 ou 10 letras e números (ex.: PR800005)`);
			if (!cadastradas.has(item.empresa)) problemas.push(`${linha}: escolha a empresa`);
			if (!item.csts.length) problemas.push(`${linha}: marque ao menos um CST`);
		}
		return item;
	});
	const repetidos = beneficios.filter((b, i) => b.codigo && beneficios.findIndex((o) => o.codigo === b.codigo && o.empresa === b.empresa) !== i);
	repetidos.forEach((b) => problemas.push(`Benefício fiscal ${b.codigo}: aparece mais de uma vez na mesma empresa`));
	const mudou = beneficios.length !== atuais.length || beneficios.some((b, i) => chaveBeneficio(b) !== chaveBeneficio(atuais[i] || { csts: [] }));
	return { beneficios, mudou };
}

/** Como o desktop: apaga as linhas do produto e grava as da tela. */
async function gravarBeneficios(produto, beneficios, transaction) {
	await executar('DELETE FROM beneficio_fiscal_produto WHERE PRODUTO_ID = :produto', { produto }, transaction);
	for (const b of beneficios) {
		const valores = { produto, codigo: b.codigo, empresa: b.empresa };
		CSTS.forEach((c) => { valores[`cst_${c}`] = b.csts.includes(c) ? 'S' : 'N'; });
		await executar(`INSERT INTO beneficio_fiscal_produto (PRODUTO_ID, CODIGO_BENEFICIO_FISCAL, EMPRESA_ID, ${CSTS.map((c) => `CST_${c}`).join(', ')})
			VALUES (:produto, :codigo, :empresa, ${CSTS.map((c) => `:cst_${c}`).join(', ')})`, valores, transaction);
	}
}

const resumoBeneficios = (lista) => (lista || []).map((b) => `${b.codigo} (empresa ${b.empresa}: CST ${b.csts.join(', ') || 'nenhum'})`).join('; ');

// ---------- Fornecedores do produto (for_prod) ----------

async function lerFornecedores(produto, transaction) {
	const linhas = await consultar(`SELECT fp.CODIGO id, fp.FORNECEDOR fornecedor, TRIM(f.NOME_FANTASIA) nome_fantasia, TRIM(f.RAZAO_SOCIAL) razao_social,
			TRIM(f.CNPJ) cnpj, COALESCE(f.ATIVO, 'S') ativo, TRIM(fp.COD_PROD) cod_prod, fp.ULT_COMPRA ult_compra, fp.ULT_CUSTO ult_custo
		FROM ${PRINCIPAL}.for_prod fp LEFT JOIN cad_forn f ON f.CODIGO = fp.FORNECEDOR
		WHERE fp.PRODUTO = :produto ORDER BY fp.CODIGO`, { produto }, transaction);
	return linhas.map((l) => ({ ...l, id: Number(l.id), fornecedor: Number(l.fornecedor), cod_prod: l.cod_prod || '', ult_compra: dataIso(l.ult_compra), ult_custo: Number(l.ult_custo) || 0 }));
}

/**
 * Valida a grade da tela. Como o desktop: o mesmo código de produto não se repete no mesmo fornecedor em outro
 * produto (sem diferenciar maiúsculas). Linhas sem mudança não são conferidas (há pares antigos repetidos no banco).
 */
async function montarFornecedores(lista, atuais, produto, problemas, transaction) {
	if (!Array.isArray(lista)) return { fornecedores: null, mudou: false };
	const fornecedores = [];
	for (const [i, f] of lista.entries()) {
		const item = { id: Number(f.id) || 0, fornecedor: Number(f.fornecedor) || 0, cod_prod: texto(f.cod_prod) };
		const atual = item.id && atuais.find((a) => a.id === item.id);
		item.atual = atual || null;
		fornecedores.push(item);
		if (atual && atual.fornecedor === item.fornecedor && atual.cod_prod === item.cod_prod) continue;
		const linha = `Fornecedor ${i + 1}`;
		if (item.cod_prod.length > 200) problemas.push(`${linha}: código no fornecedor com até 200 caracteres`);
		const [cadastro] = item.fornecedor ? await consultar('SELECT CODIGO codigo FROM cad_forn WHERE CODIGO = :fornecedor', item, transaction) : [];
		if (!cadastro) { problemas.push(`${linha}: escolha o fornecedor`); continue; }
		if (item.cod_prod) {
			const [outro] = await consultar(`SELECT fp.PRODUTO produto, TRIM(p.DESCRICAO) descricao FROM ${PRINCIPAL}.for_prod fp LEFT JOIN cad_prod p ON p.CODIGO = fp.PRODUTO
				WHERE fp.FORNECEDOR = :fornecedor AND UPPER(TRIM(fp.COD_PROD)) = UPPER(:cod_prod) AND fp.PRODUTO <> :produto LIMIT 1`, { ...item, produto: produto || 0 }, transaction);
			if (outro) problemas.push(`${linha}: o código ${item.cod_prod} deste fornecedor já está no produto ${outro.produto} - ${outro.descricao || ''}`);
		}
	}
	const repetidos = fornecedores.filter((f, i) => f.fornecedor && fornecedores.findIndex((o) => o.fornecedor === f.fornecedor && o.cod_prod.toUpperCase() === f.cod_prod.toUpperCase()) !== i);
	repetidos.forEach((f) => problemas.push(`O fornecedor ${f.fornecedor} aparece mais de uma vez com o código "${f.cod_prod || '(sem código)'}"`));
	const mudou = fornecedores.length !== atuais.length || fornecedores.some((f) => !f.atual || f.atual.fornecedor !== f.fornecedor || f.atual.cod_prod !== f.cod_prod);
	return { fornecedores, mudou };
}

/**
 * Grava a grade: linhas removidas saem, as mantidas são alteradas no lugar (a última compra e o último custo, que as
 * compras atualizam e a cotação usa como referência "do cadastro", ficam; trocar o fornecedor da linha zera os dois)
 * e as novas entram sem compra.
 */
async function gravarFornecedores(produto, fornecedores, atuais, transaction) {
	const mantidos = new Set(fornecedores.map((f) => f.id).filter((id) => atuais.some((a) => a.id === id)));
	for (const a of atuais) {
		if (!mantidos.has(a.id)) await executar(`DELETE FROM ${PRINCIPAL}.for_prod WHERE CODIGO = :id AND PRODUTO = :produto`, { id: a.id, produto }, transaction);
	}
	for (const f of fornecedores) {
		if (f.atual && mantidos.has(f.id)) {
			if (f.atual.fornecedor === f.fornecedor && f.atual.cod_prod === f.cod_prod) continue;
			const trocou = f.atual.fornecedor !== f.fornecedor;
			await executar(`UPDATE ${PRINCIPAL}.for_prod SET FORNECEDOR = :fornecedor, COD_PROD = :cod_prod${trocou ? ', ULT_COMPRA = :sem_data, ULT_CUSTO = 0' : ''}
				WHERE CODIGO = :id AND PRODUTO = :produto`, { ...f, produto, sem_data: SEM_DATA }, transaction);
		} else {
			await executar(`INSERT INTO ${PRINCIPAL}.for_prod (FORNECEDOR, PRODUTO, ULT_COMPRA, ULT_CUSTO, COD_PROD) VALUES (:fornecedor, :produto, :sem_data, 0, :cod_prod)`,
				{ ...f, produto, sem_data: SEM_DATA }, transaction);
		}
	}
}

const nomeFornecedor = (f) => texto(f.nome_fantasia) || texto(f.razao_social) || '?';
const resumoFornecedores = (lista) => (lista || []).map((f) => `${f.fornecedor} - ${nomeFornecedor(f)}${f.cod_prod ? ` (código ${f.cod_prod})` : ''}`).join('; ');

// ---------- Autores do produto (autores_edicao_produto, módulo Editora) ----------

/*
 * Como a aba Edição > Autores do cadastro de produtos do SAX desktop: o autor é um fornecedor (cad_forn) e cada um tem o
 * percentual de comissão (direitos autorais) usado na apuração da Editora. A tabela só tem PRODUTO_ID, AUTOR_ID e
 * COMISSAO, e o desktop a regrava inteira ao salvar o produto; aqui também. Sem a tabela na base, a lista vem vazia.
 */
const semTabela = (erro) => ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(erro && (erro.original || erro).code);

async function lerAutores(produto, transaction) {
	try {
		const linhas = await consultar(`SELECT a.AUTOR_ID autor, a.COMISSAO comissao, TRIM(f.NOME_FANTASIA) nome_fantasia, TRIM(f.RAZAO_SOCIAL) razao_social,
				TRIM(f.CNPJ) cnpj, COALESCE(f.ATIVO, 'S') ativo
			FROM autores_edicao_produto a LEFT JOIN cad_forn f ON f.CODIGO = a.AUTOR_ID
			WHERE a.PRODUTO_ID = :produto ORDER BY a.AUTOR_ID`, { produto }, transaction);
		return linhas.map((l) => ({ ...l, autor: Number(l.autor), comissao: Number(l.comissao) || 0 }));
	} catch (erro) {
		if (semTabela(erro)) return [];
		throw erro;
	}
}

const COMISSAO_MAX = 100;
const mesmaComissao = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005;

/**
 * Valida a lista da tela: fornecedor existente (o que já estava gravado não é conferido de novo), comissão de 0 a 100%
 * (duas casas, como o desktop) e o mesmo autor uma vez só. A soma das comissões também não passa de 100%.
 */
async function montarAutores(lista, atuais, problemas, transaction) {
	if (!Array.isArray(lista)) return { autores: null, mudou: false };
	const autores = [];
	for (const [i, a] of lista.entries()) {
		const item = { autor: Number(a.autor) || 0, comissao: Math.round((Number(a.comissao) || 0) * 100) / 100 };
		autores.push(item);
		const linha = `Autor ${i + 1}`;
		if (item.comissao < 0 || item.comissao > COMISSAO_MAX) problemas.push(`${linha}: comissão entre 0 e 100%`);
		if (atuais.some((x) => x.autor === item.autor)) continue;
		const [cadastro] = item.autor ? await consultar('SELECT CODIGO codigo FROM cad_forn WHERE CODIGO = :autor', item, transaction) : [];
		if (!cadastro) problemas.push(`${linha}: escolha o autor (cadastro de fornecedores)`);
	}
	const repetidos = autores.filter((a, i) => a.autor && autores.findIndex((o) => o.autor === a.autor) !== i);
	repetidos.forEach((a) => problemas.push(`O autor ${a.autor} aparece mais de uma vez`));
	const total = autores.reduce((s, a) => s + a.comissao, 0);
	if (total > COMISSAO_MAX + 0.001) problemas.push(`A soma das comissões dos autores (${total.toFixed(2).replace('.', ',')}%) passa de 100%`);
	const mudou = autores.length !== atuais.length
		|| autores.some((a) => { const x = atuais.find((o) => o.autor === a.autor); return !x || !mesmaComissao(x.comissao, a.comissao); });
	return { autores, mudou };
}

async function gravarAutores(produto, autores, transaction) {
	await executar('DELETE FROM autores_edicao_produto WHERE PRODUTO_ID = :produto', { produto }, transaction);
	for (const a of autores) {
		await executar('INSERT INTO autores_edicao_produto (PRODUTO_ID, AUTOR_ID, COMISSAO) VALUES (:produto, :autor, :comissao)', { ...a, produto }, transaction);
	}
}

/** Exclusão do produto: os autores saem junto (a apuração de direitos autorais é movimento e já barra a exclusão). */
async function apagarAutores(produto, transaction) {
	try {
		await executar('DELETE FROM autores_edicao_produto WHERE PRODUTO_ID = :produto', { produto }, transaction);
	} catch (erro) {
		if (!semTabela(erro)) throw erro;
	}
}

const resumoAutores = (lista) => (lista || []).map((a) => `${a.autor} - ${nomeFornecedor(a)} (${(Number(a.comissao) || 0).toFixed(2).replace('.', ',')}%)`).join('; ');

// ---------- Especialidades do produto (produto_especialidade, módulo Editora) ----------

/*
 * Como a aba Especialidades do cadastro de produtos do SAX desktop (só no modo Editora): a lista de especialidades do
 * cadastro Editora > Cadastro > Especialidades. A tabela só tem PRODUTO_ID e ESPECIALIDADE_ID (chave estrangeira para
 * especialidades), e o desktop a regrava inteira ao salvar o produto; aqui também. Sem a tabela na base, a lista vem vazia.
 */
async function lerEspecialidades(produto, transaction) {
	try {
		const linhas = await consultar(`SELECT pe.ESPECIALIDADE_ID codigo, TRIM(e.DESCRICAO) descricao, TRIM(IFNULL(e.ESPECIFICACAO, '')) especificacao
			FROM produto_especialidade pe LEFT JOIN especialidades e ON e.ID = pe.ESPECIALIDADE_ID
			WHERE pe.PRODUTO_ID = :produto ORDER BY pe.ID`, { produto }, transaction);
		return linhas.map((l) => ({ ...l, codigo: Number(l.codigo) }));
	} catch (erro) {
		if (semTabela(erro)) return [];
		throw erro;
	}
}

/** Valida a lista da tela (códigos ou { codigo }): especialidade existente e cada uma uma vez só. */
async function montarEspecialidades(lista, atuais, problemas, transaction) {
	if (!Array.isArray(lista)) return { especialidades: null, mudou: false };
	const codigos = lista.map((e) => Number(e && typeof e === 'object' ? e.codigo ?? e.especialidade_id : e) || 0);
	if (codigos.some((c) => c <= 0)) problemas.push('Especialidades: escolha a especialidade em todas as linhas');
	const validos = codigos.filter((c) => c > 0);
	const unicos = [...new Set(validos)];
	if (unicos.length !== validos.length) problemas.push('Especialidades: a mesma especialidade está na lista mais de uma vez');
	const existentes = unicos.length
		? (await consultar('SELECT ID codigo FROM especialidades WHERE ID IN (:unicos)', { unicos }, transaction)).map((r) => Number(r.codigo))
		: [];
	unicos.filter((c) => !existentes.includes(c)).forEach((c) => problemas.push(`Especialidade ${c} não encontrada`));
	const anteriores = (atuais || []).map((e) => Number(e.codigo));
	const mudou = unicos.length !== anteriores.length || unicos.some((c, i) => c !== anteriores[i]);
	return { especialidades: unicos, mudou };
}

async function gravarEspecialidades(produto, especialidades, transaction) {
	await executar('DELETE FROM produto_especialidade WHERE PRODUTO_ID = :produto', { produto }, transaction);
	for (const especialidade of especialidades) {
		await executar('INSERT INTO produto_especialidade (PRODUTO_ID, ESPECIALIDADE_ID) VALUES (:produto, :especialidade)', { produto, especialidade }, transaction);
	}
}

/** Exclusão do produto: as especialidades saem junto (a chave estrangeira já apaga em cascata nas bases que a têm). */
async function apagarEspecialidades(produto, transaction) {
	try {
		await executar('DELETE FROM produto_especialidade WHERE PRODUTO_ID = :produto', { produto }, transaction);
	} catch (erro) {
		if (!semTabela(erro)) throw erro;
	}
}

const resumoEspecialidades = (lista) => (lista || [])
	.map((e) => `${e.codigo} - ${texto(e.descricao) || '?'}${texto(e.especificacao) ? ` (${texto(e.especificacao)})` : ''}`).join('; ');

// ---------- Registro 0205 do SPED ----------

const cacheSped = bancoEmpresa.porEmpresa(() => ({ existe: undefined }));

/** A base tem sped_efd.reg205? (bases de demonstração não têm o banco do SPED) */
async function temReg205(transaction) {
	const cache = cacheSped();
	if (cache.existe === undefined) {
		const [linha] = await consultar('SELECT 1 existe FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = \'reg205\'',
			{ banco: `${bancoEmpresa.prefixo()}_sped_efd` }, transaction);
		cache.existe = !!linha;
	}
	return cache.existe;
}

/**
 * Como o desktop (CadProdutos.pas, ao gravar a alteração): quando a descrição muda, grava em sped_efd.reg205 a
 * descrição anterior, com a data de cadastro do produto como início e hoje como fim (registro 0205 do SPED Fiscal).
 */
async function gravarReg205({ produto, descricaoAnterior, descricaoNova, dataCadastro, hoje }, transaction) {
	if (texto(descricaoAnterior) === texto(descricaoNova)) return false;
	if (!await temReg205(transaction)) return false;
	await executar(`INSERT INTO ${SPED}.reg205 (COD_ANT_ITEM, DESCR_ANT_ITEM, DT_INI, DT_FIM) VALUES (:produto, :descricao, :inicio, :fim)`, {
		produto, descricao: String(descricaoAnterior || '').slice(0, 200), inicio: dataIso(dataCadastro) || hoje, fim: hoje,
	}, transaction);
	return true;
}

module.exports = {
	CSTS, regras, gtinValido, empresas, cestsDoNcm, conferirCest,
	lerBeneficios, montarBeneficios, gravarBeneficios, resumoBeneficios,
	lerFornecedores, montarFornecedores, gravarFornecedores, resumoFornecedores, nomeFornecedor,
	lerAutores, montarAutores, gravarAutores, apagarAutores, resumoAutores,
	lerEspecialidades, montarEspecialidades, gravarEspecialidades, apagarEspecialidades, resumoEspecialidades,
	gravarReg205,
};
