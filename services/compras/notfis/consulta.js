const b = require('../../financeiro/baixa/banco');
const colunas = require('../../vendas/nota_saida_nucleo/colunas');
const filiais = require('../../../utils/filiais_usuario');
const layout = require('./layout');
const regras = require('./regras');

/*
 * Leituras da geração do NOTFIS: opções da tela, histórico (cad_notfis), expedições, cadastros e as notas que entram no
 * arquivo, com a prévia montada sem gravar nada.
 *
 * Notas, como o desktop (btnFiltrarClick): as da expedição escolhida ou as da transportadora com data de saída no
 * período. Diferente do desktop, só entram notas de saída, não canceladas e da empresa escolhida (o desktop levava
 * também entradas, canceladas e notas de outras empresas).
 */

const { ErroNotfis, n, txt, dataIso } = regras;
const unicos = (lista) => [...new Set(lista.filter(Boolean))];

/* ---------- Tabela do histórico ---------- */

/**
 * Colunas de cad_notfis, ou null quando a tabela não existe neste banco (scripts_banco/script_cad_notfis.sql ainda não
 * aplicado): a geração funciona, só não fica no histórico.
 */
async function colunasHistorico(t = null) {
	try {
		const cols = await colunas.colunas(b.PRI, 'cad_notfis', t);
		return cols && cols.size ? cols : null;
	} catch (e) {
		return null;
	}
}

/* ---------- Opções ---------- */

async function empresas(req, t = null) {
	const condicao = await filiais.condicao(req, 'E.FILIAL');
	const linhas = await b.consultar(`SELECT E.FILIAL codigo, IFNULL(E.NOME_REDUZ, '') nome FROM ${b.PRI()}.empresas E
		WHERE E.SITUACAO = 'A'${condicao} ORDER BY E.FILIAL`, {}, t);
	return linhas.map((e) => ({ codigo: n(e.codigo), nome: `${String(e.codigo).padStart(2, '0')} - ${txt(e.nome)}` }));
}

/** Parâmetros do sistema usados: último sequencial e a característica de cubagem dos produtos. */
async function parametros(t = null) {
	const cols = await colunas.colunas(b.PRI, 'parametros', t);
	const seq = cols.has('NOTFIS_SEQUENCIAL') ? 'NOTFIS_SEQUENCIAL' : '0';
	const cub = cols.has('CARACTERISTICA_CUBAGEM_ID') ? 'CARACTERISTICA_CUBAGEM_ID' : '0';
	const [p] = await b.consultar(`SELECT IFNULL(${seq}, 0) sequencial, IFNULL(${cub}, 0) cubagem FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	return { sequencial: n(p && p.sequencial), cubagem: n(p && p.cubagem), temSequencial: cols.has('NOTFIS_SEQUENCIAL') };
}

/** GET /notfis/opcoes */
async function opcoes(req) {
	const [lista, p, historico] = await Promise.all([empresas(req), parametros(), colunasHistorico()]);
	const { data } = regras.agora();
	return {
		empresas: lista,
		versoes: [{ codigo: '31', nome: 'PROCEDA 3.1' }, { codigo: '50', nome: 'PROCEDA 5.0' }],
		padroes: {
			empresa: lista.length === 1 ? lista[0].codigo : 0,
			data_inicial: regras.inicioDoMes(data),
			data_final: data,
			versao: '31',
			sequencia: (p.sequencial % 999) + 1,
		},
		historico_disponivel: !!historico,
	};
}

/* ---------- Cadastros ---------- */

async function empresa(codigo, t = null) {
	const [e] = await b.consultar(`SELECT FILIAL codigo, IFNULL(RAZAO_SOCIAL, '') razao, IFNULL(NOME_REDUZ, '') reduzido, IFNULL(CNPJ, '') cnpj,
			IFNULL(INSCRICAO, '') ie, IFNULL(ENDERECO, '') endereco, IFNULL(NUMERO, '') numero, IFNULL(COMPLEMENTO, '') complemento,
			IFNULL(BAIRRO, '') bairro, IFNULL(CIDADE, '') cidade, IFNULL(CEP, '') cep, IFNULL(ESTADO, '') uf,
			IFNULL(COD_CIDADE_IBGE, 0) municipio, IFNULL(TELEFONE, '') telefone
		FROM ${b.PRI()}.empresas WHERE FILIAL = :c`, { c: codigo }, t);
	return e || null;
}

async function transportadora(codigo, t = null) {
	if (!codigo) return null;
	const [f] = await b.consultar(`SELECT CODIGO codigo, IFNULL(RAZAO_SOCIAL, '') razao, IFNULL(NOME_FANTASIA, '') fantasia, IFNULL(CNPJ, '') cnpj
		FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: codigo }, t);
	return f ? { codigo: n(f.codigo), razao: txt(f.razao) || txt(f.fantasia), cnpj: txt(f.cnpj) } : null;
}

const NAO_CANCELADA = 'IFNULL(YEAR(e.DATA_HORA_CANCEL), 0) = 0';

/** Expedição: data (do cadastro, como o desktop), transportadora e responsável. */
async function expedicao(codigo, t = null) {
	if (!codigo) return null;
	const [e] = await b.consultar(`SELECT e.CODIGO codigo, DATE_FORMAT(e.DATA_HORA_CADASTRO, '%Y-%m-%d') data,
			DATE_FORMAT(e.DATA_HORA_CADASTRO, '%H:%i') hora, e.TRANSPORTADORA transportadora, IFNULL(v.NOME, '') responsavel,
			${NAO_CANCELADA} ativa
		FROM ${b.PRI()}.expedicoes e LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = e.RESPONSAVEL
		WHERE e.CODIGO = :c`, { c: codigo }, t);
	return e ? { codigo: n(e.codigo), data: dataIso(e.data), hora: txt(e.hora), transportadora: n(e.transportadora), responsavel: txt(e.responsavel), ativa: !!n(e.ativa) } : null;
}

/** GET /notfis/expedicoes: expedições com notas da empresa (as mais recentes, ou pelo código). */
async function expedicoes(req, query = {}) {
	const empresaId = regras.inteiro(query.empresa);
	if (!empresaId || !(await filiais.liberada(req, empresaId))) return { data: [] };
	const codigo = regras.inteiro(query.texto);
	const linhas = await b.consultar(`SELECT e.CODIGO codigo, DATE_FORMAT(e.DATA_HORA_CADASTRO, '%Y-%m-%d %H:%i') data, e.TRANSPORTADORA transportadora,
			IFNULL(f.RAZAO_SOCIAL, '') transportadora_nome, IFNULL(v.NOME, '') responsavel, COUNT(nf.CODIGO) notas
		FROM ${b.PRI()}.expedicoes e
		JOIN ${b.PRI()}.fatur_exped fe ON fe.EXPED = e.CODIGO
		JOIN ${b.PRI()}.cad_nf nf ON nf.CODIGO = fe.FATUR AND nf.FILIAL = :empresa AND IFNULL(nf.CANCELADA, 'N') <> 'S'
		LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = e.TRANSPORTADORA
		LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = e.RESPONSAVEL
		WHERE ${NAO_CANCELADA}${codigo ? ' AND e.CODIGO = :codigo' : ''}
		GROUP BY e.CODIGO ORDER BY e.CODIGO DESC LIMIT 30`, { empresa: empresaId, codigo }, null);
	return {
		data: linhas.map((e) => ({
			codigo: n(e.codigo), data: txt(e.data), transportadora: n(e.transportadora), transportadora_nome: txt(e.transportadora_nome),
			responsavel: txt(e.responsavel), notas: n(e.notas),
		})),
	};
}

/* ---------- Notas ---------- */

const CAMPOS_NOTA = `nf.CODIGO codigo, nf.FILIAL filial, nf.NUMERO_NF numero, IFNULL(s.NOME, '') serie, IFNULL(nf.CHAVE_NFE, '') chave,
	nf.PROTOCOLO_NFE protocolo, DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') emissao, DATE_FORMAT(nf.DATA_SAIDA_ENTRADA, '%Y-%m-%d') saida,
	nf.CODIGO_CLI_FOR destino, nf.CLI_FOR cli_for, IFNULL(nf.CFOP, '') cfop, nf.FRETE frete, nf.TOTAL_PRODUTOS total_produtos,
	nf.TOTAL_NF total_nf, (IFNULL(nf.DESC_PROD, 0) + IFNULL(nf.DESC_SERV, 0)) desconto, nf.VALOR_SEGURO seguro,
	nf.VALOR_OUTRAS_DESPESAS outras, nf.BASE_ICMS base_icms, nf.VALOR_ICMS icms, nf.BASE_ICMS_SUB base_st, nf.VALOR_ICMS_SUB st,
	nf.VALOR_ICMS_REC icms_retido, nf.VALOR_IPI ipi, nf.PIS_DEST pis, nf.COFINS_DEST cofins, nf.PESO_BRUTO peso_bruto,
	nf.PESO_LIQUIDO peso_liquido, nf.QUANTIDADE volumes, IFNULL(nf.CIDADE_CLI_FOR, '') cidade_destino`;

const juncoes = () => `JOIN ${b.PRI()}.transacoes t ON t.FILIAL = nf.FILIAL AND t.CODIGO = nf.TRANSACAO
	LEFT JOIN ${b.PRI()}.series s ON s.FILIAL = nf.FILIAL AND s.CODIGO = nf.SERIE`;
const SAIDA_VALIDA = `t.ENT_SAI = 'S' AND IFNULL(nf.CANCELADA, 'N') <> 'S'`;

/** Notas da expedição (todas as da expedição, e quantas ficaram de fora por serem de outra empresa ou canceladas). */
async function notasDaExpedicao(empresaId, expedicaoId, t) {
	const linhas = await b.consultar(`SELECT ${CAMPOS_NOTA}, (nf.FILIAL = :empresa AND ${SAIDA_VALIDA}) entra
		FROM ${b.PRI()}.fatur_exped fe JOIN ${b.PRI()}.cad_nf nf ON nf.CODIGO = fe.FATUR ${juncoes()}
		WHERE fe.EXPED = :expedicao ORDER BY fe.SEQUENCIA, nf.CODIGO LIMIT ${regras.MAX_NOTAS + 1}`, { empresa: empresaId, expedicao: expedicaoId }, t);
	return { notas: linhas.filter((l) => n(l.entra)), fora: linhas.filter((l) => !n(l.entra)).length };
}

/** Notas da transportadora com data de saída no período. */
async function notasDoPeriodo(d, t) {
	const notas = await b.consultar(`SELECT ${CAMPOS_NOTA}
		FROM ${b.PRI()}.cad_nf nf ${juncoes()}
		WHERE nf.FILIAL = :empresa AND nf.TRANSPORTADORA = :transportadora AND ${SAIDA_VALIDA}
		  AND nf.DATA_SAIDA_ENTRADA BETWEEN :di AND :df
		ORDER BY nf.CODIGO LIMIT ${regras.MAX_NOTAS + 1}`, { empresa: d.empresa, transportadora: d.transportadora, di: d.data_inicial, df: d.data_final }, t);
	return { notas, fora: 0 };
}

const DESTINATARIO = (tabela, nome, documento, ie, telefone) => `SELECT CODIGO codigo, IFNULL(${nome}, '') nome, IFNULL(${documento}, '') documento,
	IFNULL(${ie}, '') ie, IFNULL(ENDERECO, '') endereco, IFNULL(NUMERO, '') numero, IFNULL(COMPLEMENTO, '') complemento,
	IFNULL(BAIRRO, '') bairro, IFNULL(CIDADE, '') cidade, IFNULL(CEP, '') cep, IFNULL(ESTADO, '') uf, IFNULL(COD_CIDADE_IBGE, 0) municipio,
	IFNULL(PAIS, '') pais, IFNULL(${telefone}, '') telefone, IFNULL(CONTRIB, '') contribuinte, IFNULL(ATIV_EMPR, '') atividade
	FROM ${b.PUB()}.${tabela} WHERE CODIGO IN (:lista)`;

/** Destinatários das notas: clientes (cad_clie) e, nas notas para fornecedor, cad_forn. Chave "C:codigo" / "F:codigo". */
async function destinatarios(notas, t) {
	const mapa = new Map();
	const clientes = unicos(notas.filter((x) => txt(x.cli_for) !== 'F').map((x) => n(x.destino)));
	const fornecedores = unicos(notas.filter((x) => txt(x.cli_for) === 'F').map((x) => n(x.destino)));
	if (clientes.length) {
		for (const c of await b.consultar(DESTINATARIO('cad_clie', 'NOME', 'CPF', 'RG', 'TELEFONE_COM'), { lista: clientes }, t)) mapa.set(`C:${c.codigo}`, c);
	}
	if (fornecedores.length) {
		for (const f of await b.consultar(DESTINATARIO('cad_forn', 'RAZAO_SOCIAL', 'CNPJ', 'INSCRICAO', 'TELEFONE'), { lista: fornecedores }, t)) mapa.set(`F:${f.codigo}`, f);
	}
	return mapa;
}

const chaveDestino = (nota) => `${txt(nota.cli_for) === 'F' ? 'F' : 'C'}:${n(nota.destino)}`;

/**
 * Peso cubado de cada nota, como o desktop (CalculoPesoCubado): soma de quantidade × valor da característica de cubagem
 * do produto (parâmetro CARACTERISTICA_CUBAGEM_ID). Só os produtos da nota (movimento F, não cancelado).
 */
async function cubagens(notas, caracteristica, t) {
	const mapa = new Map();
	if (!caracteristica || !notas.length) return mapa;
	const linhas = await b.consultar(`SELECT m.CHAVE_MVTO nota,
			SUM(m.QUANTIDADE * (REPLACE(IFNULL(c.VALOR, '0'), ',', '.') + 0)) cubagem
		FROM ${b.PRI()}.mvto_produtos m JOIN ${b.PUB()}.carac_prod c ON c.PRODUTO = m.PRODUTO AND c.CARAC = :carac
		WHERE m.CHAVE_MVTO IN (:lista) AND m.TIPO = 'F' AND IFNULL(m.CANCELADA, 'N') <> 'S'
		GROUP BY m.CHAVE_MVTO`, { carac: caracteristica, lista: notas.map((x) => n(x.codigo)) }, t);
	for (const l of linhas) mapa.set(n(l.nota), n(l.cubagem));
	return mapa;
}

/** Nota como a tela mostra. */
function notaDaTela(row, cad, cubagem, avisos) {
	return {
		codigo: n(row.codigo), numero: n(row.numero), serie: txt(row.serie), emissao: dataIso(row.emissao), saida: dataIso(row.saida),
		destinatario: cad ? `${row.destino} - ${txt(cad.nome)}` : `${row.destino} - (sem cadastro)`,
		documento: cad ? txt(cad.documento) : '', cidade: cad ? `${txt(cad.cidade)} / ${txt(cad.uf)}` : txt(row.cidade_destino),
		frete: txt(row.frete), volumes: Math.trunc(n(row.volumes)), peso_bruto: n(row.peso_bruto), peso_cubado: Math.round(n(cubagem) * 10000) / 10000,
		total_produtos: regras.r2(row.total_produtos), total_nf: regras.r2(row.total_nf), chave: txt(row.chave), avisos,
	};
}

/**
 * Tudo o que o arquivo precisa, sem gravar: confere o formulário, a empresa liberada, a expedição/transportadora e lê
 * as notas. Devolve { dados (normalizados), empresa, transportadora, expedicao, notas (tela), arquivo (dados do layout),
 * nome, fora, cubagem }.
 */
async function montar(req, corpo, t = null) {
	const d = regras.dadosDoCorpo(corpo);
	const erros = regras.conferirFiltro(d);
	if (d.empresa && !(await filiais.liberada(req, d.empresa))) erros.push('Empresa não liberada para o seu usuário.');
	let exp = null;
	if (d.expedicao) {
		exp = await expedicao(d.expedicao, t);
		if (!exp) erros.push(`Expedição ${d.expedicao} não encontrada.`);
		else if (!exp.ativa) erros.push(`A expedição ${d.expedicao} está cancelada.`);
		else if (!exp.transportadora) erros.push(`A expedição ${d.expedicao} não tem transportadora.`);
		else Object.assign(d, { transportadora: exp.transportadora, data_inicial: exp.data, data_final: exp.data });
	}
	const [emp, transp, p] = await Promise.all([
		d.empresa ? empresa(d.empresa, t) : null, transportadora(d.transportadora, t), parametros(t),
	]);
	if (d.empresa && !emp) erros.push('Empresa não encontrada.');
	if (d.transportadora && !transp) erros.push(`Transportadora ${d.transportadora} não encontrada.`);
	if (erros.length) throw new ErroNotfis(422, `Revise os dados do arquivo:<br>${erros.join('<br>')}`, { erros });

	const { notas: linhas, fora } = d.expedicao ? await notasDaExpedicao(d.empresa, d.expedicao, t) : await notasDoPeriodo(d, t);
	if (linhas.length > regras.MAX_NOTAS) {
		throw new ErroNotfis(422, `O arquivo passa de ${regras.MAX_NOTAS} notas. Diminua o período.`);
	}
	const [cadastros, cubas] = await Promise.all([destinatarios(linhas, t), cubagens(linhas, p.cubagem, t)]);
	const ufGerador = regras.txt(emp.uf).toUpperCase();
	const notasTela = [];
	const notasArquivo = [];
	for (const row of linhas) {
		const cad = cadastros.get(chaveDestino(row)) || null;
		const dest = cad ? regras.destinatarioDoCadastro(cad) : regras.destinatarioDoCadastro({ nome: '', cidade: row.cidade_destino });
		const cub = cubas.get(n(row.codigo)) || 0;
		notasTela.push(notaDaTela(row, cad, cub, regras.avisosDaNota(row, cad ? dest : null)));
		notasArquivo.push(regras.notaDoBanco(row, dest, cub, ufGerador));
	}
	return {
		dados: d, empresa: emp, transportadora: transp, expedicao: exp, fora, cubagem: p.cubagem > 0,
		notas: notasTela,
		nome: layout.nomeArquivo(d.versao, d.data_inicial, d.sequencia),
		arquivo: (geradoEm) => ({
			versao: d.versao, geradoEm, sequencia: d.sequencia,
			remetente: regras.txt(emp.razao).toUpperCase(), destinatario: transp.razao.toUpperCase(),
			embarcadora: regras.embarcadoraDaEmpresa(emp), notas: notasArquivo,
		}),
	};
}

/** Registros do histórico que já usaram o sequencial (aviso na prévia; não impede). */
async function sequencialUsado(sequencia, id, t = null) {
	if (!(await colunasHistorico(t))) return [];
	return b.consultar(`SELECT ID id, NOME_ARQUIVO nome, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') data FROM ${b.PRI()}.cad_notfis
		WHERE SEQUENCIA = :s AND ID <> :id ORDER BY ID DESC LIMIT 5`, { s: sequencia, id: id || 0 }, t);
}

/** POST /notfis/previa */
async function previa(req, corpo) {
	const m = await montar(req, corpo);
	return {
		nome_arquivo: m.nome,
		versao: m.dados.versao,
		sequencia: m.dados.sequencia,
		empresa: { codigo: n(m.empresa.codigo), nome: txt(m.empresa.reduzido) || txt(m.empresa.razao), cnpj: txt(m.empresa.cnpj) },
		transportadora: m.transportadora,
		expedicao: m.expedicao,
		periodo: { data_inicial: m.dados.data_inicial, data_final: m.dados.data_final },
		notas: m.notas,
		fora_da_empresa: m.fora,
		cubagem_configurada: m.cubagem,
		sequencial_usado: await sequencialUsado(m.dados.sequencia, m.dados.id),
		resumo: regras.resumo(m.notas),
	};
}

/* ---------- Histórico ---------- */

const extra = (cols, coluna, sql, padrao = 'NULL') => (cols.has(coluna) ? sql : padrao);

/** GET /notfis: arquivos gerados (cad_notfis), do mais recente para o mais antigo. */
async function historico(req, query = {}) {
	const cols = await colunasHistorico();
	if (!cols) return { total: 0, data: [], historico_disponivel: false };
	const params = {};
	let where = await filiais.condicao(req, 'a.FILIAL');
	const empresaId = regras.inteiro(query.empresa);
	if (empresaId) { where += ' AND a.FILIAL = :empresa'; params.empresa = empresaId; }
	const transp = regras.inteiro(query.transportadora);
	if (transp) { where += ' AND a.TRANSPORTADORA_ID = :transp'; params.transp = transp; }
	const di = dataIso(query.data_inicial);
	const df = dataIso(query.data_final);
	if (di) { where += ' AND a.DATA_CADASTRO >= :di'; params.di = di; }
	if (df) { where += ' AND a.DATA_CADASTRO <= :df'; params.df = df; }
	const texto = txt(query.texto).slice(0, 60);
	if (texto) {
		params.like = `%${texto}%`;
		params.num = regras.inteiro(texto);
		where += ` AND (a.NOME_ARQUIVO LIKE :like OR f.RAZAO_SOCIAL LIKE :like${params.num ? ' OR a.ID = :num OR a.EXPEDICAO_ID = :num OR a.TRANSPORTADORA_ID = :num OR a.SEQUENCIA = :num' : ''})`;
	}
	const de = `FROM ${b.PRI()}.cad_notfis a LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = a.TRANSPORTADORA_ID WHERE 1 = 1${where}`;
	const [{ total }] = await b.consultar(`SELECT COUNT(*) total ${de}`, params);
	const limit = Math.min(Math.max(regras.inteiro(query.limit) || 25, 1), 200);
	const offset = regras.inteiro(query.offset);
	const linhas = await b.consultar(`SELECT a.ID id, a.SEQUENCIA sequencia, a.FILIAL empresa, IFNULL(e.NOME_REDUZ, '') empresa_nome,
			a.TRANSPORTADORA_ID transportadora, IFNULL(f.RAZAO_SOCIAL, '') transportadora_nome, a.EXPEDICAO_ID expedicao,
			a.USUARIO_ID usuario, IFNULL(v.NOME, '') usuario_nome, DATE_FORMAT(a.DATA_INICIAL, '%Y-%m-%d') data_inicial,
			DATE_FORMAT(a.DATA_FINAL, '%Y-%m-%d') data_final, DATE_FORMAT(a.DATA_CADASTRO, '%Y-%m-%d') data_cadastro,
			IFNULL(a.NOME_ARQUIVO, '') nome_arquivo, IFNULL(a.VERSAO, '') versao, IFNULL(a.LOCAL_ARQUIVO, '') local_arquivo,
			${extra(cols, 'QTDE_NOTAS', 'a.QTDE_NOTAS')} notas, ${extra(cols, 'VALOR_TOTAL', 'a.VALOR_TOTAL')} valor_total,
			${extra(cols, 'ARQUIVO', 'a.ARQUIVO IS NOT NULL', '0')} tem_arquivo
		FROM ${b.PRI()}.cad_notfis a
		LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = a.TRANSPORTADORA_ID
		LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = a.FILIAL
		LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = a.USUARIO_ID
		WHERE 1 = 1${where} ORDER BY a.ID DESC LIMIT ${limit} OFFSET ${offset}`, params);
	return {
		total: n(total),
		historico_disponivel: true,
		data: linhas.map((l) => ({
			...l,
			id: n(l.id), sequencia: n(l.sequencia), empresa: n(l.empresa), transportadora: n(l.transportadora), expedicao: n(l.expedicao),
			usuario: n(l.usuario), versao: txt(l.versao).replace(/^ve/, ''), notas: l.notas === null ? null : n(l.notas),
			valor_total: l.valor_total === null ? null : regras.r2(l.valor_total), tem_arquivo: !!n(l.tem_arquivo),
		})),
	};
}

/** Um registro do histórico (com o arquivo guardado, quando houver), conferindo a empresa liberada. */
async function registro(req, id, t = null, comArquivo = false) {
	const cols = await colunasHistorico(t);
	if (!cols) throw new ErroNotfis(404, 'O histórico do NOTFIS ainda não foi criado neste banco (script_cad_notfis.sql).');
	const [r] = await b.consultar(`SELECT a.ID id, a.SEQUENCIA sequencia, a.FILIAL empresa, a.TRANSPORTADORA_ID transportadora,
			a.EXPEDICAO_ID expedicao, DATE_FORMAT(a.DATA_INICIAL, '%Y-%m-%d') data_inicial, DATE_FORMAT(a.DATA_FINAL, '%Y-%m-%d') data_final,
			IFNULL(a.NOME_ARQUIVO, '') nome_arquivo, IFNULL(a.VERSAO, '') versao,
			${comArquivo && cols.has('ARQUIVO') ? 'a.ARQUIVO' : 'NULL'} arquivo
		FROM ${b.PRI()}.cad_notfis a WHERE a.ID = :id`, { id }, t);
	if (!r) throw new ErroNotfis(404, `Arquivo NOTFIS ${id} não encontrado.`);
	if (!(await filiais.liberada(req, r.empresa))) throw new ErroNotfis(403, 'Este arquivo é de uma empresa não liberada para o seu usuário.');
	return {
		...r, id: n(r.id), sequencia: n(r.sequencia), empresa: n(r.empresa), transportadora: n(r.transportadora), expedicao: n(r.expedicao),
		versao: txt(r.versao).replace(/^ve/, ''), nome_arquivo: txt(r.nome_arquivo),
	};
}

module.exports = {
	colunasHistorico, empresas, parametros, opcoes, expedicoes, expedicao, transportadora, empresa,
	montar, previa, historico, registro, sequencialUsado,
};
