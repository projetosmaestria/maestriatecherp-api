const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/contrato_adm_extra_filtros');

/*
 * Imobiliária > Lançamentos extras do proprietário (SAX desktop: IMOBILIARIA/forms_cadastro/u_cadastroExtrasContratoAdm.pas,
 * forms_consulta/u_consultaExtrasContratoAdm.pas e data_module/u_dm_extrasContratoAdm.pas): regras, sem HTTP.
 *   - proprietário, imóvel (box do qual ele é sócio), serviço, data de referência, débito/crédito, valor (maior que
 *     zero) e observação obrigatórios;
 *   - o imóvel precisa de contrato de administração ativo e o proprietário precisa estar no repasse desse contrato
 *     (o lançamento grava o contrato e o tipo do imóvel, como o desktop);
 *   - inclusão em aberto (A); a alteração mantém a situação;
 *   - lançamento em prévia (P) ou faturado (F) já está na ordem de repasse: não é alterado nem excluído;
 *   - replicar: grava do mês informado até dezembro (dia 1 de cada mês, observação "<serviço> Mês <mês>/<ano>"),
 *     pulando os meses que já têm o mesmo lançamento (contrato, proprietário, imóvel e serviço, fora os cancelados);
 *   - exclusão de vários é tudo ou nada (409 com os que estão em prévia ou faturados).
 * Lançamentos de contratos de empresas não liberadas ao usuário não aparecem e respondem "não encontrado".
 */

class ErroExtra extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SQL = filtros.SQL;
const dataSql = filtros.dataSql;
const publico = filtros.publico;
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const VALOR_MAXIMO = 99999999.99; // decimal(10,2)

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mesAno = (d) => `${String(d).slice(5, 7)}/${String(d).slice(0, 4)}`;
const limiteLiberadas = (liberadas) => (liberadas ? (liberadas.length ? `AND a.LIG_ID_FILIAL IN (${liberadas.map(Number).join(',')})` : 'AND 1 = 0') : '');

/** Observação sugerida/replicada: "<serviço> Mês <mês>/<ano>" (como o desktop). */
const observacaoDoMes = (servicoNome, data) => `${String(servicoNome || '').trim()} Mês ${MESES[Number(String(data).slice(5, 7)) - 1]}/${String(data).slice(0, 4)}`.trim();

// ---------------------------------------------------------------- leitura

const CAMPOS_LEITURA = () => `x.ID_CONTROLE codigo, x.LIG_ID_CONTRATO contrato, a.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome,
	x.LIG_ID_PROPRIETARIO proprietario, TRIM(f.RAZAO_SOCIAL) proprietario_nome, TRIM(f.NOME_FANTASIA) proprietario_fantasia, f.CNPJ proprietario_cnpj,
	x.LIG_ID_IMOVEL imovel, x.TIPO_IMOVEL tipo_imovel, ${SQL.imovel()} imovel_nome, x.LIG_ID_SERVICO servico, TRIM(s.APLICACAO) servico_nome,
	${dataSql('x.DATA_REFER')} referencia, x.VALOR_EXTRA valor, COALESCE(x.DEB_CRE, 'D') deb_cre, x.OBSERVACAO observacao, x.SITUACAO situacao,
	x.LIG_ID_ORDEM_ADM ordem, ${dataSql('x.DATA_CADASTRO')} data_cadastro, ${dataSql('x.DATA_ALTERACAO')} data_alteracao,
	${SQL.contratoAtivo()} contrato_ativo`;

function normalizar(l) {
	return {
		...l,
		codigo: codificar(l.codigo),
		contrato: Number(l.contrato) || 0,
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		proprietario: Number(l.proprietario) || 0,
		proprietario_nome: l.proprietario_nome || '',
		proprietario_fantasia: l.proprietario_fantasia || '',
		proprietario_cnpj: l.proprietario_cnpj || '',
		imovel: Number(l.imovel) || 0,
		tipo_imovel: l.tipo_imovel === 'S' ? 'S' : 'B',
		imovel_nome: l.imovel_nome || '',
		servico: Number(l.servico) || 0,
		servico_nome: l.servico_nome || '',
		valor: Number(l.valor) || 0,
		deb_cre: l.deb_cre === 'C' ? 'C' : 'D',
		observacao: l.observacao || '',
		ordem: Number(l.ordem) || 0,
		situacao_nome: filtros.SITUACOES[l.situacao] || l.situacao,
	};
}

/** Lançamento no formato da tela, ou null (inexistente ou de empresa não liberada). */
async function ler(codigo, liberadas = null) {
	const [l] = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE x.ID_CONTROLE = :codigo ${limiteLiberadas(liberadas)}`, { codigo });
	return l ? normalizar(l) : null;
}

async function lerOuFalhar(codigo, liberadas = null) {
	const r = await ler(codigo, liberadas);
	if (!r) throw new ErroExtra('nao_encontrado', `Lançamento extra ${codigo} não encontrado.`);
	return r;
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'x.ID_CONTROLE',
	referencia: 'x.DATA_REFER',
	proprietario: 'proprietario_nome',
	imovel: 'imovel_nome',
	servico: 'servico_nome',
	valor: 'x.VALOR_EXTRA',
	situacao: 'x.SITUACAO',
	ordem: 'x.LIG_ID_ORDEM_ADM',
	deb_cre: 'x.DEB_CRE',
	contrato: 'x.LIG_ID_CONTRATO',
	filial: 'a.LIG_ID_FILIAL',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, x.ID_CONTROLE DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, x.ID_CONTROLE DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: referência mais recente primeiro
	return 'x.DATA_REFER DESC, proprietario_nome, x.ID_CONTROLE DESC';
}

/** Situações pedidas ("A,P"): só as válidas; vazio = todas. */
const situacoesPedidas = (v) => [...new Set(String(v || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => filtros.SITUACOES[s]))];

/**
 * Listagem: busca (proprietário, serviço, imóvel ou observação, como o desktop, e o número do lançamento), filtros
 * da barra (situações, débito/crédito, período da referência, empresa, proprietário, imóvel, serviço, contrato),
 * filtro avançado, colunas escolhidas, ordem e página. Devolve também os totais de débitos e créditos do filtro.
 * liberadas: empresas do usuário (null = todas).
 */
async function listar(q, { permitido, liberadas = null }) {
	const where = ['x.ID_CONTROLE <> 0'];
	const repl = {};
	if (liberadas) where.push(liberadas.length ? `a.LIG_ID_FILIAL IN (${liberadas.map(Number).join(',')})` : '1 = 0');
	if (parseInt(q.filial, 10) > 0) { where.push('a.LIG_ID_FILIAL = :filial'); repl.filial = parseInt(q.filial, 10); }
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `x.ID_CONTROLE IN (${ids.join(',')})` : '1 = 0');
	}
	const situacoes = situacoesPedidas(q.situacao);
	if (situacoes.length) where.push(`x.SITUACAO IN (${situacoes.map((s) => `'${s}'`).join(',')})`);
	if (q.deb_cre === 'D' || q.deb_cre === 'C') { where.push("COALESCE(x.DEB_CRE, 'D') = :debCre"); repl.debCre = q.deb_cre; }
	if (dataIso(q.inicio)) { where.push('x.DATA_REFER >= :inicio'); repl.inicio = q.inicio; }
	if (dataIso(q.fim)) { where.push('x.DATA_REFER <= :fim'); repl.fim = q.fim; }
	for (const [param, coluna] of [['proprietario', 'x.LIG_ID_PROPRIETARIO'], ['imovel', 'x.LIG_ID_IMOVEL'], ['servico', 'x.LIG_ID_SERVICO'], ['contrato', 'x.LIG_ID_CONTRATO']]) {
		if (parseInt(q[param], 10) > 0) { where.push(`${coluna} = :${param}`); repl[param] = parseInt(q[param], 10); }
	}

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['f.RAZAO_SOCIAL LIKE :texto', 'f.NOME_FANTASIA LIKE :texto', 's.APLICACAO LIKE :texto',
			`COALESCE(${SQL.imovel()}, '') LIKE :texto`, 'x.OBSERVACAO LIKE :texto'];
		if (/^\d+$/.test(texto)) { busca.push('x.ID_CONTROLE = :codigoBusca'); repl.codigoBusca = codigoReal(texto); }
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroExtra('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(IF(COALESCE(x.DEB_CRE, 'D') = 'D', x.VALOR_EXTRA, 0)) debitos,
		SUM(IF(x.DEB_CRE = 'C', x.VALOR_EXTRA, 0)) creditos FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const totais = { total: Number(t.total) || 0, debitos: Number(t.debitos) || 0, creditos: Number(t.creditos) || 0 };
	if (q.somente_total === '1') return totais;

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { ...totais, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- validação

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const proprietario = parseInt(corpo.proprietario, 10) || 0;
	if (proprietario <= 0) problemas.push('Informe o proprietário.');
	const imovel = parseInt(corpo.imovel, 10) || 0;
	if (imovel <= 0) problemas.push('Escolha o imóvel.');
	const servico = parseInt(corpo.servico, 10) || 0;
	if (servico <= 0) problemas.push('Informe o serviço.');
	const referencia = dataIso(corpo.referencia);
	if (!referencia) problemas.push('Informe a data de referência.');
	const debCre = String(corpo.deb_cre || '').toUpperCase();
	if (!['D', 'C'].includes(debCre)) problemas.push('Escolha se o lançamento é débito ou crédito ao proprietário.');
	const valor = numero(corpo.valor);
	if (Number.isNaN(valor) || valor <= 0) problemas.push('Informe o valor do serviço (maior que zero).');
	else if (valor > VALOR_MAXIMO) problemas.push('O valor é maior que o permitido (99.999.999,99).');
	const observacao = String(corpo.observacao ?? '').trim();
	if (!observacao) problemas.push('Informe a observação.');
	else if (observacao.length > 255) problemas.push('A observação tem no máximo 255 caracteres.');
	return {
		dados: { proprietario, imovel, servico, referencia, deb_cre: debCre, valor: Math.round(valor * 100) / 100, observacao, replicar: corpo.replicar === 'S' || corpo.replicar === true },
		problemas,
	};
}

/**
 * Confere os cadastros e o contrato ativo do imóvel. Devolve { dados (com contrato e tipo_imovel), avisos }.
 * antes: o lançamento em alteração (na alteração, o imóvel atual vale mesmo se o box estiver inativo).
 */
async function validar(corpo, { antes = null, liberadas = null } = {}) {
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.proprietario > 0) {
		const [f] = await consultar(`SELECT CODIGO FROM ${publico()}.cad_forn WHERE CODIGO = :c`, { c: dados.proprietario });
		if (!f) problemas.push(`Proprietário ${dados.proprietario} não encontrado no cadastro de fornecedores.`);
	}
	let servicoNome = '';
	if (dados.servico > 0) {
		const [s] = await consultar(`SELECT TRIM(APLICACAO) nome FROM ${publico()}.cad_serv WHERE CODIGO = :c`, { c: dados.servico });
		if (!s) problemas.push(`Serviço ${dados.servico} não encontrado no cadastro de serviços.`);
		else servicoNome = s.nome || '';
	}
	let contrato = null;
	if (dados.imovel > 0 && dados.proprietario > 0) {
		const mesmoImovel = antes && antes.imovel === dados.imovel && antes.tipo_imovel === 'B';
		const [b] = await consultar(`SELECT b.ID_BOX codigo, TRIM(b.NUMERO) nome, b.LIG_ID_FILIAL filial, IF(b.ATIVO = 'True', 'S', 'N') ativo,
			EXISTS(SELECT 1 FROM box_socios so WHERE so.LIG_ID_BOX = b.ID_BOX AND so.LIG_CODIGO_SOCIO = :prop) socio
			FROM boxes b WHERE b.ID_BOX = :imovel`, { imovel: dados.imovel, prop: dados.proprietario });
		if (!b) problemas.push(`Imóvel ${dados.imovel} não encontrado.`);
		else if (liberadas && !liberadas.includes(Number(b.filial))) problemas.push(`O imóvel ${b.nome || dados.imovel} é de uma empresa não liberada para você.`);
		else if (b.ativo !== 'S' && !mesmoImovel) problemas.push(`O imóvel ${b.nome || dados.imovel} está inativo.`);
		else if (!Number(b.socio) && !mesmoImovel) problemas.push(`O proprietário não é sócio do imóvel ${b.nome || dados.imovel}.`);
		else {
			// Contrato de administração ativo do imóvel e o proprietário no repasse (como o desktop ao gravar)
			const [c] = await consultar(`SELECT a.ID_CONTRATO codigo, a.TIPO_IMOVEL tipo,
				EXISTS(SELECT 1 FROM contrato_adm_repasse r WHERE r.LIG_ID_CONTRATO = a.ID_CONTRATO AND r.LIG_ID_PROPRIETARIO = :prop) no_repasse
				FROM contrato_adm a WHERE a.ATIVO = 'True' AND a.TIPO_IMOVEL = 'B' AND a.LIG_ID_IMOVEL = :imovel ORDER BY a.ID_CONTRATO DESC LIMIT 1`,
			{ imovel: dados.imovel, prop: dados.proprietario });
			if (!c) problemas.push(`O imóvel ${b.nome || dados.imovel} não tem contrato de administração ativo.`);
			else if (!Number(c.no_repasse)) problemas.push(`O proprietário não está na lista de repasse do contrato de administração ${c.codigo} do imóvel ${b.nome || dados.imovel}.`);
			else contrato = Number(c.codigo);
		}
	}
	if (problemas.length) throw new ErroExtra('invalido', problemas.join(' '), { erros: problemas });
	return { dados: { ...dados, contrato, tipo_imovel: 'B', servico_nome: servicoNome } };
}

/** Lançamentos iguais (contrato, proprietário, imóvel e serviço) no mês da data, fora os cancelados e o próprio. */
async function iguaisNoMes(d, data, ignorar = 0, transaction) {
	const [{ qtd }] = await consultar(`SELECT COUNT(*) qtd FROM contrato_adm_extras WHERE LIG_ID_CONTRATO = :contrato AND LIG_ID_PROPRIETARIO = :proprietario
		AND LIG_ID_IMOVEL = :imovel AND LIG_ID_SERVICO = :servico AND SITUACAO <> 'C' AND ID_CONTROLE <> :ignorar
		AND DATA_REFER BETWEEN :inicio AND LAST_DAY(:inicio)`,
	{ contrato: d.contrato, proprietario: d.proprietario, imovel: d.imovel, servico: d.servico, ignorar, inicio: `${String(data).slice(0, 7)}-01` }, transaction);
	return Number(qtd) || 0;
}

const aviso = (d) => `Já existe lançamento de ${d.servico_nome || `serviço ${d.servico}`} para este proprietário e imóvel em ${mesAno(d.referencia)}. Confira se não está repetido.`;

async function inserir(d, referencia, observacao, transaction) {
	const [id] = await principal.query(`INSERT INTO contrato_adm_extras (LIG_ID_CONTRATO, LIG_ID_PROPRIETARIO, LIG_ID_SERVICO, DATA_REFER, VALOR_EXTRA, DEB_CRE,
		OBSERVACAO, SITUACAO, LIG_ID_ORDEM_ADM, DATA_CADASTRO, LIG_ID_MVTO_ADM, LIG_ID_IMOVEL, TIPO_IMOVEL)
		VALUES (:contrato, :proprietario, :servico, :referencia, :valor, :debCre, :observacao, 'A', 0, :hoje, 0, :imovel, :tipo)`, {
		replacements: { contrato: d.contrato, proprietario: d.proprietario, servico: d.servico, referencia, valor: d.valor, debCre: d.deb_cre, observacao, hoje: hoje(), imovel: d.imovel, tipo: d.tipo_imovel },
		type: QueryTypes.INSERT, transaction,
	});
	return Number(id) || 0;
}

/** Meses de `inicio` até dezembro do mesmo ano (dia 1), com a conferência de lançamento igual. */
async function gravarMeses(d, mesInicial, transaction) {
	const ano = Number(String(d.referencia).slice(0, 4));
	const criados = [];
	const pulados = [];
	for (let mes = mesInicial; mes <= 12; mes++) {
		const data = `${ano}-${String(mes).padStart(2, '0')}-01`;
		if (await iguaisNoMes(d, data, 0, transaction)) { pulados.push(mesAno(data)); continue; }
		criados.push(await inserir(d, data, observacaoDoMes(d.servico_nome, data).slice(0, 255), transaction));
	}
	return { criados, pulados, ano };
}

// ---------------------------------------------------------------- gravação

/**
 * Inclui o lançamento; com replicar, um por mês do mês informado até dezembro (pulando os meses que já têm).
 * Devolve { registros, avisos, pulados }.
 */
async function incluir(corpo, { liberadas = null } = {}) {
	const { dados } = await validar(corpo, { liberadas });
	if (dados.replicar) {
		const { criados, pulados, ano } = await principal.transaction((transaction) => gravarMeses(dados, Number(dados.referencia.slice(5, 7)), transaction));
		if (!criados.length) {
			throw new ErroExtra('invalido', `Nenhum lançamento foi gravado: todos os meses de ${mesAno(dados.referencia)} até 12/${ano} já têm este lançamento.`);
		}
		const registros = await Promise.all(criados.map((c) => lerOuFalhar(c)));
		return { registros, pulados, avisos: pulados.length ? [`Meses que já tinham este lançamento e ficaram de fora: ${pulados.join(', ')}.`] : [] };
	}
	const avisos = (await iguaisNoMes(dados, dados.referencia)) ? [aviso(dados)] : [];
	const codigo = await inserir(dados, dados.referencia, dados.observacao);
	return { registros: [await lerOuFalhar(codigo)], pulados: [], avisos };
}

/** Situação que impede alterar ou excluir (já está na ordem de repasse). */
function bloqueio(r, acao) {
	if (r.situacao === 'F') return `O lançamento ${r.codigo} já foi faturado na ordem de repasse ${r.ordem || ''} e não pode ser ${acao}.`.replace('  ', ' ');
	if (r.situacao === 'P') return `O lançamento ${r.codigo} está na prévia da ordem de repasse ${r.ordem}. Desfaça a prévia antes.`;
	return '';
}

/** Devolve { antes, depois, avisos }. */
async function alterar(id, corpo, { liberadas = null } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, liberadas);
	const motivo = bloqueio(antes, 'alterado');
	if (motivo) throw new ErroExtra('invalido', motivo, { erros: [motivo] });
	const { dados } = await validar({ ...corpo, replicar: 'N' }, { antes, liberadas });
	const avisos = (await iguaisNoMes(dados, dados.referencia, codigo)) ? [aviso(dados)] : [];
	await executar(`UPDATE contrato_adm_extras SET LIG_ID_CONTRATO = :contrato, LIG_ID_PROPRIETARIO = :proprietario, LIG_ID_SERVICO = :servico,
		DATA_REFER = :referencia, VALOR_EXTRA = :valor, DEB_CRE = :debCre, OBSERVACAO = :observacao, LIG_ID_IMOVEL = :imovel, TIPO_IMOVEL = :tipo,
		DATA_ALTERACAO = :hoje WHERE ID_CONTROLE = :codigo AND SITUACAO NOT IN ('P', 'F')`, {
		contrato: dados.contrato, proprietario: dados.proprietario, servico: dados.servico, referencia: dados.referencia, valor: dados.valor,
		debCre: dados.deb_cre, observacao: dados.observacao, imovel: dados.imovel, tipo: dados.tipo_imovel, hoje: hoje(), codigo,
	});
	return { antes, depois: await lerOuFalhar(codigo), avisos };
}

/**
 * Mais ações > Replicar lançamento: copia o lançamento para os meses seguintes até dezembro (dia 1, observação do
 * mês), pulando os meses que já têm. Usa o contrato ativo atual do imóvel. Devolve { origem, registros, pulados }.
 */
async function replicar(id, { liberadas = null } = {}) {
	const codigo = codigoReal(id);
	const origem = await lerOuFalhar(codigo, liberadas);
	const mes = Number(String(origem.referencia).slice(5, 7));
	if (!origem.referencia || mes >= 12) {
		throw new ErroExtra('invalido', 'O lançamento é de dezembro: não há meses seguintes no mesmo ano para replicar.');
	}
	const { dados } = await validar({
		proprietario: origem.proprietario, imovel: origem.imovel, servico: origem.servico, referencia: origem.referencia,
		deb_cre: origem.deb_cre, valor: origem.valor, observacao: origem.observacao || '-',
	}, { antes: origem, liberadas });
	const { criados, pulados, ano } = await principal.transaction((transaction) => gravarMeses(dados, mes + 1, transaction));
	if (!criados.length) {
		throw new ErroExtra('invalido', `Nenhum lançamento foi gravado: todos os meses de ${String(mes + 1).padStart(2, '0')}/${ano} até 12/${ano} já têm este lançamento.`);
	}
	return { origem, registros: await Promise.all(criados.map((c) => lerOuFalhar(c))), pulados };
}

const descrever = (r) => `${r.servico_nome || `serviço ${r.servico}`} ${mesAno(r.referencia)}, proprietário ${r.proprietario}, imóvel ${r.imovel_nome || r.imovel}`;

/** Exclui os lançamentos informados, tudo ou nada (409 com os que estão em prévia ou faturados). Devolve os excluídos. */
async function excluir(ids, { liberadas = null } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroExtra('invalido', 'Informe os lançamentos a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c, liberadas)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroExtra('nao_encontrado', `Lançamento(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const bloqueados = registros.filter((r) => r.situacao === 'P' || r.situacao === 'F').map((r) => ({
		codigo: r.codigo,
		nome: `Lançamento ${r.codigo} - ${descrever(r)}`,
		usos: [r.situacao === 'F' ? `faturado na ordem de repasse ${r.ordem}` : `na prévia da ordem de repasse ${r.ordem}`],
	}));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroExtra('em_uso', `Nenhum lançamento foi excluído. Já estão na ordem de repasse: ${lista}. Desmarque esses lançamentos e exclua os demais.`, { bloqueados });
	}
	await executar("DELETE FROM contrato_adm_extras WHERE ID_CONTROLE IN (:codigos) AND SITUACAO NOT IN ('P', 'F')", { codigos });
	return registros;
}

// ---------------------------------------------------------------- consultas auxiliares

/**
 * Imóveis do proprietário para o formulário (box ativo do qual ele é sócio, das empresas liberadas), com o contrato
 * de administração ativo e se ele está no repasse. incluir: imóvel atual do lançamento (aparece mesmo inativo).
 */
async function imoveisDoProprietario(proprietario, { liberadas = null, incluir = 0 } = {}) {
	const prop = parseInt(proprietario, 10) || 0;
	if (prop <= 0) return [];
	const atual = parseInt(incluir, 10) || 0;
	const filtroFilial = liberadas ? (liberadas.length ? `AND b.LIG_ID_FILIAL IN (${liberadas.map(Number).join(',')})` : 'AND 1 = 0') : '';
	const linhas = await consultar(`SELECT b.ID_BOX codigo, TRIM(b.NUMERO) nome, b.LIG_ID_FILIAL filial, IF(b.ATIVO = 'True', 'S', 'N') ativo,
		(SELECT a.ID_CONTRATO FROM contrato_adm a WHERE a.ATIVO = 'True' AND a.TIPO_IMOVEL = 'B' AND a.LIG_ID_IMOVEL = b.ID_BOX ORDER BY a.ID_CONTRATO DESC LIMIT 1) contrato
		FROM boxes b WHERE (b.ID_BOX = :atual OR (b.ATIVO = 'True' AND EXISTS(SELECT 1 FROM box_socios so WHERE so.LIG_ID_BOX = b.ID_BOX AND so.LIG_CODIGO_SOCIO = :prop)))
		${filtroFilial} ORDER BY b.NUMERO`, { prop, atual });
	const contratos = linhas.map((l) => Number(l.contrato)).filter((c) => c > 0);
	const noRepasse = new Set(contratos.length ? (await consultar('SELECT LIG_ID_CONTRATO c FROM contrato_adm_repasse WHERE LIG_ID_PROPRIETARIO = :prop AND LIG_ID_CONTRATO IN (:contratos)',
		{ prop, contratos })).map((r) => Number(r.c)) : []);
	return linhas.map((l) => ({
		codigo: Number(l.codigo), nome: l.nome || '', filial: Number(l.filial) || 0, ativo: l.ativo,
		contrato: Number(l.contrato) || 0, no_repasse: noRepasse.has(Number(l.contrato)) ? 'S' : 'N',
	}));
}

/** Resumo para a prévia: o lançamento, o contrato, a ordem de repasse e as contas contábeis do serviço. */
async function resumo(id, liberadas) {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, liberadas);
	const [contrato] = await consultar(`SELECT ID_CONTRATO codigo, ${dataSql('DATA_VIGENCIA_INICIAL')} inicio, ${dataSql('DATA_VIGENCIA_FINAL')} fim,
		IF(ATIVO = 'True', 'S', 'N') ativo FROM contrato_adm WHERE ID_CONTRATO = :c`, { c: r.contrato });
	const [ordem] = r.ordem ? await consultar(`SELECT ID_ORDEM codigo, TRIM(DESCRICAO) descricao, ${dataSql('DATA_REFER_FATUR')} referencia,
		${dataSql('DATA_FATURAMENTO')} faturamento FROM ordens_contrato_adm WHERE ID_ORDEM = :o`, { o: r.ordem }).catch(() => []) : [];
	// Contas contábeis do serviço (Contabilidade > parâmetros da imobiliária): as da empresa do contrato, ou as gerais
	const contas = await consultar(`SELECT p.LIG_ID_FILIAL filial, DEB.COD_CONTABIL debito_codigo, DEB.COD_RELACIONAL debito_externo, TRIM(DEB.NOME) debito_nome,
		CRE.COD_CONTABIL credito_codigo, CRE.COD_RELACIONAL credito_externo, TRIM(CRE.NOME) credito_nome
		FROM contabil_param_imobiliaria_extras p LEFT JOIN plano_contabil DEB ON DEB.CODIGO = p.LIG_ID_CONTA_DEBITO
		LEFT JOIN plano_contabil CRE ON CRE.CODIGO = p.LIG_ID_CONTA_CREDITO
		WHERE p.LIG_ID_SERVICO = :servico ORDER BY p.LIG_ID_FILIAL = :filial DESC, p.ID LIMIT 1`, { servico: r.servico, filial: r.filial }).catch(() => []);
	return {
		...r,
		contrato_dados: contrato ? { ...contrato, codigo: Number(contrato.codigo) } : null,
		ordem_dados: ordem ? { ...ordem, codigo: Number(ordem.codigo), descricao: ordem.descricao || '' } : null,
		contabilidade: contas[0] ? Object.fromEntries(Object.entries(contas[0]).map(([k, v]) => [k, v === null ? '' : String(v).trim()])) : null,
	};
}

module.exports = {
	ErroExtra, listar, ler, lerOuFalhar, incluir, alterar, replicar, excluir, imoveisDoProprietario, resumo, descrever,
	observacaoDoMes, codigoReal, br, fmt,
};
