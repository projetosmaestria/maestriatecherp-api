const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { inteiro, r2 } = require('../../../utils/valores');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Leituras do Relatório MDF-e: opções da tela, a lista paginada com os totais, o relatório completo (agrupado como o
 * relatorioMdfe.fr3, com os condutores e os documentos de cada MDF-e) e o detalhe de um MDF-e para a prévia.
 *
 * Estrutura do banco: cad_mdfe existe em 116 bancos; 32 não têm a data e a hora de encerramento e 1 também não tem
 * os CEPs (o relatório do desktop dava erro neles). Aqui as colunas que faltam ficam vazias.
 * `filiais` (de utils/filiais_usuario.condicao) limita às empresas liberadas ao usuário.
 */

const LIMITE_PAGINA = 500;
const LIMITE_RELATORIO = 10000;
const semCrase = (banco) => String(banco).replace(/`/g, '');
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;
const HORA = (c) => `TIME_FORMAT(${c}, '%H:%i')`;

// Colunas que entraram depois e o valor que valem quando o banco não tem
const PADROES = { DATA_ENCERRAMENTO: 'NULL', HORA_ENCERRAMENTO: 'NULL', CEP_CARREGAMENTO: "''", CEP_DESCARREGAMENTO: "''" };

const cache = bancoEmpresa.porEmpresa(() => ({ estrutura: null }));

async function lerEstrutura() {
	const banco = semCrase(b.PRI());
	const linhas = await b.consultar(`SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco
		AND TABLE_NAME IN ('cad_mdfe', 'cad_mdfe_condutor', 'cad_mdfe_xml')`, { banco });
	const e = {};
	linhas.forEach((l) => { (e[l.t] = e[l.t] || new Set()).add(l.c.toUpperCase()); });
	if (!e.cad_mdfe) throw regras.erro(422, 'Este banco não tem a tabela de manifestos (MDF-e).');
	return { colunas: e.cad_mdfe, condutores: !!e.cad_mdfe_condutor, documentos: !!e.cad_mdfe_xml };
}
/** { colunas, condutores, documentos }, lida uma vez por empresa. */
function estrutura() {
	const c = cache();
	if (!c.estrutura) c.estrutura = lerEstrutura().catch((e) => { c.estrutura = null; throw e; });
	return c.estrutura;
}

/** FROM: cad_mdfe (com as colunas que faltam vazias) e a empresa. */
function fonte(e) {
	const faltam = Object.entries(PADROES).filter(([col]) => !e.colunas.has(col)).map(([col, v]) => `${v} AS ${col}`);
	const mdfe = faltam.length ? `(SELECT x.*, ${faltam.join(', ')} FROM ${b.PRI()}.cad_mdfe x)` : `${b.PRI()}.cad_mdfe`;
	return `FROM ${mdfe} a LEFT JOIN ${b.PRI()}.empresas emp ON emp.FILIAL = a.filial`;
}

const colunas = (e, chaveGrupo) => `a.codigo AS id, a.filial AS empresa, TRIM(emp.NOME_REDUZ) AS empresa_nome, TRIM(emp.RAZAO_SOCIAL) AS empresa_razao,
	a.numero_mdfe AS numero, TRIM(a.chave_mdfe) AS chave, a.situacao_mdfe AS situacao, a.CANCELADA AS cancelada,
	${DATA('a.data_emissao')} AS emissao, ${HORA('a.hora_emissao')} AS hora_emissao, ${DATA('a.data_transmissao')} AS transmissao, ${HORA('a.hora_transmissao')} AS hora_transmissao,
	${DATA('a.DATA_ENCERRAMENTO')} AS encerramento, ${HORA('a.HORA_ENCERRAMENTO')} AS hora_encerramento,
	TRIM(a.uf_carregamento) AS uf_carregamento, TRIM(a.uf_descarregamento) AS uf_descarregamento, TRIM(a.CEP_CARREGAMENTO) AS cep_carregamento,
	TRIM(a.CEP_DESCARREGAMENTO) AS cep_descarregamento, a.total_valor_total_carga AS valor_carga, a.total_peso_bruto AS peso_bruto,
	UPPER(TRIM(a.veiculo_placa)) AS placa, TRIM(a.veiculo_uf) AS veiculo_uf, UPPER(TRIM(a.reboque_placa)) AS reboque_placa, TRIM(a.reboque_uf) AS reboque_uf,
	TRIM(a.protocolo_mdfe) AS protocolo, a.ambiente_mdfe AS ambiente, TRIM(a.ult_motivo_mdfe) AS ultimo_motivo,
	${e.condutores ? regras.CONDUTOR(b.PRI(), b.PUB()) : 'NULL'} AS condutor,
	${e.condutores ? `(SELECT COUNT(*) FROM ${b.PRI()}.cad_mdfe_condutor cq WHERE cq.codigo_mdfe = a.codigo)` : '0'} AS condutores_qtd,
	${chaveGrupo} AS grupo`;

function paraTela(l) {
	const zero = (v) => (v && v !== '0' ? v : '');
	const cep = (v) => (/\d/.test(v || '') ? v : ''); // há bancos com "-" gravado no CEP vazio
	return {
		id: Number(l.id), empresa: Number(l.empresa) || 0, empresa_nome: l.empresa_nome || l.empresa_razao || '', numero: Number(l.numero) || 0, chave: l.chave || '',
		situacao: l.situacao, situacao_nome: t.SITUACOES[l.situacao] || l.situacao || '', cancelada: l.cancelada === 'S',
		emissao: l.emissao || '', hora_emissao: l.hora_emissao || '', transmissao: l.transmissao || '', hora_transmissao: l.hora_transmissao || '',
		encerramento: l.encerramento || '', hora_encerramento: l.encerramento ? l.hora_encerramento || '' : '',
		dias: regras.diasAteEncerramento(l.emissao, l.encerramento),
		uf_carregamento: l.uf_carregamento || '', uf_descarregamento: l.uf_descarregamento || '', cep_carregamento: cep(l.cep_carregamento), cep_descarregamento: cep(l.cep_descarregamento),
		valor_carga: r2(l.valor_carga), peso_bruto: Math.round((Number(l.peso_bruto) || 0) * 10000) / 10000,
		placa: l.placa || '', veiculo_uf: l.veiculo_uf || '', reboque_placa: l.reboque_placa || '', reboque_uf: l.reboque_uf || '',
		protocolo: zero(l.protocolo), ambiente: Number(l.ambiente) === 2 ? 'Homologação' : 'Produção', ultimo_motivo: zero(l.ultimo_motivo),
		condutor: l.condutor || '', condutores_qtd: Number(l.condutores_qtd) || 0, grupo: l.grupo === null || l.grupo === undefined ? '' : String(l.grupo),
	};
}

const ORDENS = {
	numero: 'a.numero_mdfe', emissao: 'a.data_emissao', empresa: 'a.filial', situacao: 'a.situacao_mdfe', encerramento: 'a.DATA_ENCERRAMENTO',
	valor_carga: 'a.total_valor_total_carga', peso_bruto: 'a.total_peso_bruto', placa: 'a.veiculo_placa', condutor: 'condutor',
};
function ordem(q, padrao) {
	try {
		const o = JSON.parse(q.ordem || '[]')[0];
		const dir = o && String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (o && ORDENS[o.campo]) return `${ORDENS[o.campo]} ${dir}, a.codigo ${dir}`;
	} catch (e) { /* ordem inválida: a do relatório */ }
	return padrao;
}

/** Empresas liberadas ao usuário (como o desktop: todas para o supervisor) e as opções fixas. */
async function opcoes({ filiais = '' } = {}) {
	const empresas = await b.consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome, TRIM(RAZAO_SOCIAL) AS razao FROM ${b.PRI()}.empresas
		WHERE FILIAL > 0${filiais.replace(/a\.filial/g, 'FILIAL')} ORDER BY FILIAL`);
	return {
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(3, '0')} - ${e.nome || e.razao || ''}` })),
		situacoes: t.SITUACOES, situacoes_padrao: t.SITUACOES_PADRAO, agrupamentos: t.AGRUPAMENTOS, periodicidades: t.PERIODICIDADES, maximo_dias: t.MAXIMO_DIAS,
	};
}

/** Lista paginada: { total, totais: { quantidade, carga, peso }, data, filtros }. limit -1 = até LIMITE_RELATORIO. */
async function listar(q = {}, { filiais = '' } = {}) {
	const f = regras.normalizarFiltros(q);
	const e = await estrutura();
	const { sql, params } = regras.condicoes(f, { pri: b.PRI(), filiais });
	const grupo = regras.agrupamento(f, { pri: b.PRI(), pub: b.PUB() });
	const [cont] = await b.consultar(`SELECT COUNT(*) AS quantidade, COALESCE(SUM(a.total_valor_total_carga), 0) AS carga, COALESCE(SUM(a.total_peso_bruto), 0) AS peso
		${fonte(e)} WHERE ${sql}`, params);
	const totais = { quantidade: Number(cont.quantidade), carga: r2(cont.carga), peso: Math.round((Number(cont.peso) || 0) * 10000) / 10000 };
	const pedido = Number(q.limit);
	const limite = pedido === -1 ? LIMITE_RELATORIO : Math.min(Math.max(pedido || 50, 1), LIMITE_PAGINA);
	const offset = pedido === -1 ? 0 : Math.max(Number(q.offset) || 0, 0);
	const linhas = await b.consultar(`SELECT ${colunas(e, grupo.chave)} ${fonte(e)} WHERE ${sql}
		ORDER BY ${ordem(q, f.agrupar === 'nenhum' ? 'a.data_emissao DESC, a.numero_mdfe DESC, a.codigo DESC' : grupo.ordem)} LIMIT ${limite} OFFSET ${offset}`, params);
	const data = linhas.map((l) => {
		const m = paraTela(l);
		return f.agrupar === 'nenhum' ? m : { ...m, grupo_rotulo: regras.rotuloGrupo(f, m.grupo) };
	});
	return { total: totais.quantidade, totais, data, filtros: f };
}

/** Condutores dos MDF-e: Map id -> [{ nome, cpf, cnh }]. */
async function condutoresDe(ids) {
	const e = await estrutura();
	const mapa = new Map();
	if (!ids.length || !e.condutores) return mapa;
	const linhas = await b.consultar(`SELECT c.codigo_mdfe AS id, COALESCE(NULLIF(TRIM(c.nome), ''), TRIM(v.NOME)) AS nome, TRIM(c.cpfcnpj) AS cpf, TRIM(v.NUMERO_CNH) AS cnh
		FROM ${b.PRI()}.cad_mdfe_condutor c LEFT JOIN ${b.PUB()}.cad_vend v ON v.CPF = c.cpfcnpj AND c.cpfcnpj <> ''
		WHERE c.codigo_mdfe IN (:ids) ORDER BY c.codigo_mdfe, c.codigo`, { ids }).catch(() => b.consultar(`SELECT c.codigo_mdfe AS id, TRIM(c.nome) AS nome, TRIM(c.cpfcnpj) AS cpf, '' AS cnh
		FROM ${b.PRI()}.cad_mdfe_condutor c WHERE c.codigo_mdfe IN (:ids) ORDER BY c.codigo_mdfe, c.codigo`, { ids })); // banco sem a CNH no cadastro
	for (const l of linhas) {
		const lista = mapa.get(Number(l.id)) || [];
		if (!lista.some((x) => x.cpf === (l.cpf || '') && x.nome === (l.nome || ''))) lista.push({ nome: l.nome || '', cpf: l.cpf || '', cnh: l.cnh || '' });
		mapa.set(Number(l.id), lista);
	}
	return mapa;
}

/**
 * Documentos dos MDF-e (o subrelatório de notas do desktop): Map id -> [{ tipo, serie, numero, chave }]. A NF-e vem do
 * cad_nf e o CT-e do cad_cte; sem o vínculo, a série e o número saem da chave (o desktop deixava em branco).
 */
async function documentosDe(ids) {
	const e = await estrutura();
	const mapa = new Map();
	if (!ids.length || !e.documentos) return mapa;
	const linhas = await b.consultar(`SELECT d.codigo_mdfe AS id, d.tipo_doc AS tipo, TRIM(d.chave_acesso) AS chave,
		CASE WHEN d.tipo_doc = 'CTE' THEN TRIM(sc.NOME) ELSE TRIM(sn.NOME) END AS serie, CASE WHEN d.tipo_doc = 'CTE' THEN c.NUMERO_CTE ELSE nf.NUMERO_NF END AS numero
		FROM ${b.PRI()}.cad_mdfe_xml d
		LEFT JOIN ${b.PRI()}.cad_nf nf ON d.tipo_doc <> 'CTE' AND d.chave_mvto > 0 AND nf.CODIGO = d.chave_mvto
		LEFT JOIN ${b.PRI()}.series sn ON sn.CODIGO = nf.SERIE AND sn.FILIAL = nf.FILIAL
		LEFT JOIN ${b.PRI()}.cad_cte c ON d.tipo_doc = 'CTE' AND d.chave_mvto > 0 AND c.ID_CTE = d.chave_mvto
		LEFT JOIN ${b.PRI()}.series sc ON sc.CODIGO = c.LIG_ID_SERIE
		WHERE d.codigo_mdfe IN (:ids) ORDER BY d.codigo_mdfe, numero, d.codigo`, { ids })
		.catch(() => b.consultar(`SELECT d.codigo_mdfe AS id, d.tipo_doc AS tipo, TRIM(d.chave_acesso) AS chave, '' AS serie, NULL AS numero
			FROM ${b.PRI()}.cad_mdfe_xml d WHERE d.codigo_mdfe IN (:ids) ORDER BY d.codigo_mdfe, d.codigo`, { ids })); // banco sem CT-e
	for (const l of linhas) {
		const daChave = regras.documentoDaChave(l.chave);
		const modelo = String(l.chave || '').replace(/\D/g, '').slice(20, 22);
		const tipo = l.tipo || (modelo === '57' ? 'CTE' : 'NFE');
		const lista = mapa.get(Number(l.id)) || [];
		lista.push({ tipo: tipo === 'CTE' ? 'CT-e' : 'NF-e', serie: l.numero ? l.serie || daChave.serie : daChave.serie, numero: l.numero ? String(l.numero) : daChave.numero, chave: l.chave || '' });
		mapa.set(Number(l.id), lista);
	}
	return mapa;
}

/** Nome da empresa escolhida para o cabeçalho ("001 - NOME"). */
async function nomeEmpresa(codigo) {
	if (!codigo) return '';
	const [l] = await b.consultar(`SELECT CONCAT(LPAD(FILIAL, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL))) AS n FROM ${b.PRI()}.empresas WHERE FILIAL = :e`, { e: codigo });
	return l ? l.n : String(codigo);
}

/** Relatório completo na ordem do agrupamento: { linhas (com condutores e documentos), grupos, geral, descricao, limitado, total }. */
async function relatorio(q = {}, opcoesUsuario = {}) {
	const r = await listar({ ...q, ordem: '', limit: -1 }, opcoesUsuario);
	const f = r.filtros;
	const ids = r.data.map((l) => l.id);
	const [condutores, documentos, empresa] = await Promise.all([condutoresDe(ids), documentosDe(ids), nomeEmpresa(f.empresa)]);
	const linhas = r.data.map((l) => ({ ...l, condutores: condutores.get(l.id) || [], documentos: documentos.get(l.id) || [] }));
	const { grupos, geral } = regras.totalizar(linhas, f);
	return { linhas, grupos, geral, descricao: regras.descricaoFiltros(f, { empresa }), agrupar: f.agrupar, limitado: r.total > r.data.length, total: r.total };
}

/** MDF-e para a prévia (com os condutores e os documentos); null quando não existe ou é de empresa não liberada. */
async function detalhe(id, { filiais = '' } = {}) {
	const e = await estrutura();
	const codigo = inteiro(id);
	const [l] = await b.consultar(`SELECT ${colunas(e, "''")} ${fonte(e)} WHERE a.codigo = :id AND a.codigo > 0${filiais}`, { id: codigo });
	if (!l) return null;
	const [condutores, documentos] = await Promise.all([condutoresDe([codigo]), documentosDe([codigo])]);
	return { ...paraTela(l), condutores: condutores.get(codigo) || [], documentos: documentos.get(codigo) || [] };
}

module.exports = { estrutura, opcoes, listar, relatorio, detalhe, condutoresDe, documentosDe, LIMITE_RELATORIO };
