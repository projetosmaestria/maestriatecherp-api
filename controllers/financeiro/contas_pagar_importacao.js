const { QueryTypes } = require('sequelize');
const ContasPagar = require('../../models/financeiro/contas_pagar');
const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const vencimentos = require('../../utils/vencimento');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const cadastro = require('./contas_pagar')._cadastro;

/*
 * Financeiro > Utilitários > Importar contas a pagar (uImportarContasPagar.pas do desktop): planilha XLS/XLSX/CSV com as
 * colunas do desktop, na mesma ordem:
 *   FILIAL; DOCUMENTO; FORNECEDOR; NOME; VALOR; VENCIMENTO; HISTORICO; CENTRO_CUSTO; TIPO_PAGAMENTO; DATA_LANCAMENTO; SERIE;
 *   COMPETENCIA; PLANO_FINANCEIRO; CNPJ/CPF; PROJETO; ATIVIDADE
 * (CENTRO_CUSTO = centro de custo, coluna DEPART; PLANO_FINANCEIRO = plano financeiro, coluna CENTRO_CUSTO do título;
 * NOME só identifica o fornecedor na planilha). O front lê o arquivo e manda as linhas.
 *
 *   POST /contas_pagar/importacao/conferir   confere todas as linhas (erros e avisos por linha), sem gravar
 *   POST /contas_pagar/importacao            grava tudo numa transação: com qualquer erro, nada é gravado (422)
 *
 * Diferenças do desktop (correções): tudo ou nada (o desktop parava no meio e deixava a importação pela metade); projeto e
 * atividade lidos das colunas certas (o desktop lia a coluna do CNPJ e a do projeto); códigos conferidos antes (empresa,
 * fornecedor, plano, centro, tipo, série, projeto/atividade) com as mesmas regras do cadastro de Pagamentos; CNPJ/CPF que
 * é de mais de um fornecedor exige o código; avisos de título repetido (no arquivo ou já lançado). Exige 115.18.
 */

const PERMISSAO = { codigo: '115.18', caminho: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Importar contas a pagar (115.18)' };
const COLUNAS = ['FILIAL', 'DOCUMENTO', 'FORNECEDOR', 'NOME', 'VALOR', 'VENCIMENTO', 'HISTORICO', 'CENTRO_CUSTO', 'TIPO_PAGAMENTO', 'DATA_LANCAMENTO',
	'SERIE', 'COMPETENCIA', 'PLANO_FINANCEIRO', 'CNPJ/CPF', 'PROJETO', 'ATIVIDADE'];
const MAXIMO = 2000;

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements = {}) => db_financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const digitos = (v) => texto(v).replace(/\D/g, '');
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const normalizarCabecalho = (v) => texto(v).toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_');

// ---------- leitura dos valores da planilha ----------

/** Número: 1234.56 (Excel) ou "1.234,56" / "1234,56" / "1234.56" (texto). */
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = texto(v).replace(/[R$\s]/g, '');
	if (!t) return NaN;
	const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
	return /^-?\d+(\.\d+)?$/.test(n) ? Number(n) : NaN;
}
/** Inteiro de código (vazio = 0; inválido = NaN). */
function codigo(v) {
	const t = texto(v);
	if (!t) return 0;
	const n = numero(t);
	return Number.isInteger(n) && n >= 0 ? n : NaN;
}
const p2 = (n) => String(n).padStart(2, '0');
function dataValida(a, m, d) {
	const dt = new Date(Date.UTC(a, m - 1, d));
	return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && a > 1900 ? `${a}-${p2(m)}-${p2(d)}` : '';
}
/** Data: AAAA-MM-DD, DD/MM/AAAA (ou DD/MM/AA) ou o número de série do Excel. Vazio = ''; inválida = null. */
function data(v) {
	if (v === null || v === undefined || texto(v) === '') return '';
	if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(texto(v))) {
		const serie = Math.floor(Number(v));
		if (serie > 20000 && serie < 80000) {
			const d = new Date(Date.UTC(1899, 11, 30) + serie * 86400000);
			return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
		}
		return null;
	}
	const t = texto(v);
	let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
	if (m) return dataValida(+m[1], +m[2], +m[3]) || null;
	m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
	if (m) return dataValida(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]) || null;
	return null;
}
/** Competência MM/AAAA (aceita também uma data). */
function competencia(v) {
	const t = texto(v);
	if (!t) return '';
	let m = t.match(/^(\d{1,2})\/(\d{4})$/);
	if (m && +m[1] >= 1 && +m[1] <= 12) return `${p2(+m[1])}/${m[2]}`;
	m = t.match(/^(\d{4})-(\d{2})$/);
	if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[2]}/${m[1]}`;
	const d = data(v);
	return d ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : null;
}

// ---------- cadastros (consultados uma vez por pedido) ----------

async function cadastros(linhas) {
	const ids = (i) => [...new Set(linhas.map((l) => codigo(l[i])).filter((x) => x > 0))];
	const docs = [...new Set(linhas.map((l) => digitos(l[13])).filter((d) => d.length >= 11))];
	const lista = (sql, l) => (l.length ? consultar(sql, { l }) : Promise.resolve([]));
	const [filiais, fornecedores, porDoc, centros, tipos, series, planos, projetos, atividades] = await Promise.all([
		lista(`SELECT FILIAL AS c, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) AS nome FROM ${PRI()}.empresas WHERE FILIAL IN (:l)`, [...new Set([1, ...ids(0)])]),
		lista(`SELECT CODIGO AS c, TRIM(COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), NOME_FANTASIA)) AS nome, REPLACE(REPLACE(REPLACE(TRIM(CNPJ), '.', ''), '-', ''), '/', '') AS doc FROM ${PUB()}.cad_forn WHERE CODIGO IN (:l)`, ids(2)),
		lista(`SELECT CODIGO AS c, TRIM(COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), NOME_FANTASIA)) AS nome, REPLACE(REPLACE(REPLACE(TRIM(CNPJ), '.', ''), '-', ''), '/', '') AS doc
			FROM ${PUB()}.cad_forn WHERE REPLACE(REPLACE(REPLACE(TRIM(CNPJ), '.', ''), '-', ''), '/', '') IN (:l) ORDER BY CODIGO`, docs),
		lista(`SELECT CODIGO AS c, TRIM(NOME) AS nome FROM ${PRI()}.centro_custo WHERE CODIGO IN (:l)`, ids(7)),
		lista(`SELECT CODIGO AS c, TRIM(NOME) AS nome, IFNULL(ATIVO, 'S') AS ativo FROM ${FIN()}.tip_rece WHERE CODIGO IN (:l)`, ids(8)),
		lista(`SELECT CODIGO AS c, TRIM(NOME) AS nome, FILIAL AS filial FROM ${PRI()}.series WHERE CODIGO IN (:l)`, ids(10)),
		lista(`SELECT CODIGO AS c, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) AS nome, TIPO AS tipo FROM ${PRI()}.plano_financeiro WHERE CODIGO IN (:l)`, ids(12)),
		lista(`SELECT ID_PROJETO AS c, TRIM(DESCRICAO) AS nome FROM ${PUB()}.projeto WHERE ID_PROJETO IN (:l)`, ids(14)).catch(() => []),
		lista(`SELECT ID_ATIVIDADE AS c, LIG_ID_PROJETO AS p, TRIM(DESCRICAO) AS nome FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE IN (:l)`, ids(15)).catch(() => []),
	]);
	const mapa = (l) => new Map(l.map((x) => [Number(x.c), x]));
	const doc = new Map();
	porDoc.forEach((f) => doc.set(f.doc, [...(doc.get(f.doc) || []), f]));
	return {
		filiais: mapa(filiais), fornecedores: mapa(fornecedores), porDoc: doc, centros: mapa(centros), tipos: mapa(tipos), series: mapa(series),
		planos: mapa(planos), projetos: mapa(projetos), atividades: new Map(atividades.map((a) => [`${a.p}|${a.c}`, a])),
	};
}

/** Títulos já lançados com o mesmo fornecedor, documento, valor e vencimento (aviso de repetição). */
async function existentes(titulos) {
	const validos = titulos.filter((t) => t.fornecedor > 0 && t.vencimento);
	if (!validos.length) return new Map();
	const linhas = await consultar(`SELECT CODIGO AS codigo, FORNECEDOR AS f, TRIM(DOCUMENTO) AS d, VALOR AS v, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS venc
		FROM ${FIN()}.ct_pagar WHERE FORNECEDOR IN (:f) AND VENCIMENTO IN (:venc)`, { f: [...new Set(validos.map((t) => t.fornecedor))], venc: [...new Set(validos.map((t) => t.vencimento))] });
	const m = new Map();
	linhas.forEach((l) => m.set([l.f, String(l.d).toUpperCase(), r2(l.v), l.venc].join('|'), l.codigo));
	return m;
}

// ---------- conferência ----------

/**
 * Confere as linhas (sem o cabeçalho). Devolve [{ linha, erros, avisos, titulo (dados para gravar), exibir (nomes) }].
 * `numeros`: número de cada linha na planilha (o front manda; sem ele, 2, 3, 4... depois do cabeçalho).
 */
async function conferirLinhas(req, linhas, numeros = []) {
	const c = await cadastros(linhas);
	const regrasCache = new Map();
	const resultado = [];
	for (let i = 0; i < linhas.length; i++) {
		const l = linhas[i];
		const erros = [];
		const avisos = [];
		const filial = codigo(l[0]) || 1;
		if (Number.isNaN(codigo(l[0]))) erros.push('FILIAL: informe o código da empresa.');
		const documento = texto(l[1]);
		if (documento.length > 30) erros.push('DOCUMENTO: até 30 caracteres.');
		// Fornecedor: código, ou CNPJ/CPF quando o código está vazio; com os dois, o CNPJ/CPF precisa ser o do fornecedor
		let fornecedor = codigo(l[2]);
		const doc = digitos(l[13]);
		let fornecedorNome = '';
		if (Number.isNaN(fornecedor)) { erros.push('FORNECEDOR: código inválido.'); fornecedor = 0; }
		if (fornecedor > 0) {
			const f = c.fornecedores.get(fornecedor);
			if (!f) erros.push(`FORNECEDOR: o fornecedor ${fornecedor} não existe.`);
			else {
				fornecedorNome = f.nome;
				if (doc && digitos(f.doc) !== doc) erros.push(`CNPJ/CPF: ${texto(l[13])} não é o documento do fornecedor ${fornecedor} (${f.doc || 'sem documento'}).`);
			}
		} else if (doc) {
			const achados = c.porDoc.get(doc) || [];
			if (!achados.length) erros.push(`CNPJ/CPF: nenhum fornecedor com o documento ${texto(l[13])}.`);
			else if (achados.length > 1) erros.push(`CNPJ/CPF: ${texto(l[13])} é de ${achados.length} fornecedores (${achados.map((x) => x.c).join(', ')}); informe o código na coluna FORNECEDOR.`);
			else { fornecedor = Number(achados[0].c); fornecedorNome = achados[0].nome; }
		} else erros.push('FORNECEDOR: informe o código do fornecedor ou o CNPJ/CPF.');
		const valor = numero(l[4]);
		if (Number.isNaN(valor) || !(valor > 0)) erros.push('VALOR: informe um valor maior que zero.');
		const vencimento = data(l[5]);
		if (!vencimento) erros.push(vencimento === null ? `VENCIMENTO: data inválida (${texto(l[5])}).` : 'VENCIMENTO: informe a data.');
		else if (vencimentos.erro(vencimento)) erros.push(`VENCIMENTO: ${vencimentos.erro(vencimento)}`);
		const lancamento = data(l[9]);
		if (lancamento === null) erros.push(`DATA_LANCAMENTO: data inválida (${texto(l[9])}).`);
		const comp = competencia(l[11]);
		if (comp === null) erros.push(`COMPETENCIA: use MM/AAAA (${texto(l[11])}).`);
		const ref = (i2, rotulo, mapaCad, extra) => {
			const v = codigo(l[i2]);
			if (Number.isNaN(v)) { erros.push(`${rotulo}: código inválido.`); return { codigo: 0 }; }
			if (!v) return { codigo: 0 };
			const x = mapaCad.get(v);
			if (!x) { erros.push(`${rotulo}: o código ${v} não existe.`); return { codigo: 0 }; }
			if (extra) extra(x, v);
			return { codigo: v, nome: x.nome };
		};
		const centro = ref(7, 'CENTRO_CUSTO (centro de custo)', c.centros);
		const tipo = ref(8, 'TIPO_PAGAMENTO', c.tipos, (x, v) => { if (String(x.ativo).toUpperCase() === 'N') erros.push(`TIPO_PAGAMENTO: o tipo ${v} está inativo.`); });
		const serie = ref(10, 'SERIE', c.series, (x, v) => { if (Number(x.filial) && Number(x.filial) !== filial) avisos.push(`A série ${v} é da empresa ${x.filial}.`); });
		const plano = ref(12, 'PLANO_FINANCEIRO', c.planos, (x, v) => { if (String(x.tipo).toUpperCase() !== 'O') erros.push(`PLANO_FINANCEIRO: o plano ${v} não é uma conta de lançamento (operacional).`); });
		const projeto = ref(14, 'PROJETO', c.projetos);
		let atividade = { codigo: 0 };
		const at = codigo(l[15]);
		if (Number.isNaN(at)) erros.push('ATIVIDADE: código inválido.');
		else if (at) {
			if (!projeto.codigo) erros.push('ATIVIDADE: a atividade exige o projeto.');
			else {
				const a = c.atividades.get(`${projeto.codigo}|${at}`);
				if (!a) erros.push(`ATIVIDADE: a atividade ${at} não é do projeto ${projeto.codigo}.`);
				else atividade = { codigo: at, nome: a.nome };
			}
		}
		const titulo = {
			filial, documento, fornecedor, valor: r2(valor), vencimento: vencimento || '', historico: texto(l[6]), depart: centro.codigo, tipo_pagamento: tipo.codigo,
			data_lancamento: lancamento || hoje(), serie: serie.codigo, competencia: comp || (vencimento ? `${vencimento.slice(5, 7)}/${vencimento.slice(0, 4)}` : ''),
			centro_custo: plano.codigo, id_projeto: projeto.codigo || null, id_atividade: atividade.codigo || null,
		};
		// Mesmas regras do cadastro de Pagamentos (empresa liberada, fornecedor do colaborador, centro de custo obrigatório na empresa)
		if (!erros.length) {
			const k = `${titulo.filial}|${titulo.fornecedor}|${titulo.depart}`;
			if (!regrasCache.has(k)) regrasCache.set(k, await cadastro.validar({ filial: titulo.filial, fornecedor: titulo.fornecedor, depart: titulo.depart, valor: 1, vencimento: hoje() }, true, req));
			erros.push(...regrasCache.get(k).filter((e) => !erros.includes(e)));
		}
		if (!c.filiais.has(filial) && !erros.some((e) => e.startsWith('Empresa'))) erros.push(`FILIAL: a empresa ${filial} não existe.`);
		resultado.push({
			linha: Number(numeros[i]) || i + 2, erros: [...new Set(erros)], avisos, titulo,
			exibir: {
				empresa: (c.filiais.get(filial) || {}).nome || '', fornecedor: fornecedorNome, nome_planilha: texto(l[3]), plano: plano.nome || '', centro: centro.nome || '',
				tipo: tipo.nome || '', serie: serie.nome || '', projeto: projeto.nome || '', atividade: atividade.nome || '', origem_fornecedor: codigo(l[2]) > 0 ? 'codigo' : 'documento',
			},
		});
	}
	// Repetições: no próprio arquivo e já lançadas
	const chave = (t) => [t.fornecedor, String(t.documento).toUpperCase(), r2(t.valor), t.vencimento].join('|');
	const vistos = new Map();
	resultado.forEach((r) => {
		const k = chave(r.titulo);
		if (vistos.has(k)) r.avisos.push(`Igual à linha ${vistos.get(k)} (fornecedor, documento, valor e vencimento).`);
		else vistos.set(k, r.linha);
	});
	const ja = await existentes(resultado.filter((r) => !r.erros.length).map((r) => r.titulo));
	resultado.forEach((r) => { const cod = ja.get(chave(r.titulo)); if (cod) r.avisos.push(`Já existe o título ${cod} com o mesmo fornecedor, documento, valor e vencimento.`); });
	return resultado;
}

// ---------- rotas ----------

async function exigir(req, res) {
	if (req.supervisor === 'S' || req.restrito || (await helper.verificarPermissao(PERMISSAO.codigo, req.userId))) return true;
	res.status(403).json({ message: `Você não tem permissão para importar contas a pagar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSAO.caminho}</small>`, permissao: PERMISSAO.codigo });
	return false;
}

/** Valida o pedido { cabecalho: [...], linhas: [[...]] }: layout e quantidade. Devolve as linhas de dados ou envia o 422. */
function linhasDoPedido(req, res) {
	const corpo = req.body || {};
	const cab = (Array.isArray(corpo.cabecalho) ? corpo.cabecalho : []).map(normalizarCabecalho);
	const esperado = COLUNAS.map(normalizarCabecalho);
	const faltam = esperado.slice(0, 14).filter((col, i) => cab[i] !== col && !(col === 'CNPJ/CPF' && /^CNPJ/.test(cab[i] || '')));
	if (faltam.length) {
		res.status(422).json({ message: `O arquivo não está no layout da importação. A primeira linha precisa ter as colunas nesta ordem: ${COLUNAS.join('; ')}.`, layout: COLUNAS, recebido: corpo.cabecalho || [] });
		return null;
	}
	const brutas = Array.isArray(corpo.linhas) ? corpo.linhas : [];
	const nums = Array.isArray(corpo.numeros) ? corpo.numeros : [];
	const pares = brutas.map((l, i) => ({ l, n: Number(nums[i]) || i + 2 })).filter((x) => Array.isArray(x.l) && x.l.some((v) => texto(v) !== ''));
	const linhas = pares.map((x) => x.l);
	if (!linhas.length) { res.status(422).json({ message: 'O arquivo não tem linhas de títulos depois do cabeçalho.' }); return null; }
	if (linhas.length > MAXIMO) { res.status(422).json({ message: `No máximo ${MAXIMO.toLocaleString('pt-BR')} títulos por arquivo (este tem ${linhas.length.toLocaleString('pt-BR')}). Divida a planilha.` }); return null; }
	return { linhas, numeros: pares.map((x) => x.n) };
}
const resumo = (r) => ({ total: r.length, validas: r.filter((x) => !x.erros.length).length, com_erro: r.filter((x) => x.erros.length).length, com_aviso: r.filter((x) => x.avisos.length).length,
	valor: r2(r.filter((x) => !x.erros.length).reduce((s, x) => s + x.titulo.valor, 0)) });

/** POST /contas_pagar/importacao/conferir */
module.exports.conferir = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const p = linhasDoPedido(req, res);
		if (!p) return;
		const r = await conferirLinhas(req, p.linhas, p.numeros);
		res.json({ ...resumo(r), layout: COLUNAS, linhas: r.map((x) => ({ linha: x.linha, erros: x.erros, avisos: x.avisos, titulo: x.titulo, exibir: x.exibir })) });
	} catch (e) {
		console.error('Conferir importação de contas a pagar:', e);
		res.status(500).json({ message: 'Não foi possível conferir o arquivo agora.' });
	}
};

/** POST /contas_pagar/importacao */
module.exports.importar = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const p = linhasDoPedido(req, res);
		if (!p) return;
		const r = await conferirLinhas(req, p.linhas, p.numeros);
		const comErro = r.filter((x) => x.erros.length);
		if (comErro.length) {
			return res.status(422).json({ message: `Nenhum título foi importado: ${comErro.length} linha(s) com erro. Corrija a planilha e confira de novo.`, ...resumo(r),
				erros: comErro.slice(0, 200).map((x) => `Linha ${x.linha}: ${x.erros.join(' ')}`) });
		}
		const hojeData = hoje();
		const criados = await db_financeiro.transaction(async (transaction) => {
			const lista = [];
			for (const x of r) {
				const dados = {
					...x.titulo, parcela: 1, parcial: 'N', desconto: 0, juros: 0, chave_mvto: 0, comprador: 0, valor_pago: 0, data_cadastro: hojeData,
				};
				cadastro.CAMPOS_APROVACAO.forEach((c) => delete dados[c]);
				// baixas-somente-leitura: título importado nasce em aberto (VALOR_PAGO 0, sem data de pagamento), como o desktop
				const t = await ContasPagar.create(dados, { transaction });
				lista.push({ codigo: t.codigo, linha: x.linha, documento: x.titulo.documento, valor: x.titulo.valor, vencimento: x.titulo.vencimento, fornecedor: x.titulo.fornecedor });
			}
			return lista;
		});
		for (const t of criados) {
			await auditoria.registrar(req, { ...cadastro.LOG, registroId: t.codigo, acao: 'I', depois: await cadastro.lerParaLog(t.codigo), descricao: `doc. ${t.documento} (importado da planilha, linha ${t.linha})` });
		}
		res.status(201).json({
			message: `${criados.length} título(s) a pagar importado(s), somando ${r2(criados.reduce((s, t) => s + t.valor, 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`,
			importados: criados.length, titulos: criados.map((t) => ({ ...t, codigo: helper.verificarCodificarPk(t.codigo) })),
		});
	} catch (e) {
		const motivo = cadastro.erroDeBanco(e);
		if (motivo) return res.status(422).json({ message: `Nenhum título foi importado: ${motivo}`, erros: [motivo] });
		console.error('Importar contas a pagar:', e);
		res.status(500).json({ message: 'Não foi possível importar o arquivo agora. Nenhum título foi gravado.' });
	}
};

module.exports._interno = { numero, codigo, data, competencia, normalizarCabecalho, COLUNAS };
