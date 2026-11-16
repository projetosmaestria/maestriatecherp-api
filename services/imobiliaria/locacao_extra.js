const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/locacao_extra_filtros');

/*
 * Imobiliária > Lançamentos extras da locação (SAX desktop: IMOBILIARIA/forms_consulta/u_consultaExtraLocacao.pas,
 * forms_cadastro/u_cadastroExtraLocacao.pas e data_module/u_dm_extraLocacao.pas, revisados no commit f911330e5 do
 * develop): regras, sem HTTP.
 *   - locação (existente, de empresa liberada e ativa para lançamento novo), imóvel da própria locação
 *     (locacao_imoveis, com o tipo B/S dele), serviço (existente e ativo; na alteração vale o já gravado), valor maior
 *     que zero, vencimento, cobrança/desconto (C/D), repassar e somar na base do IR (S/N) obrigatórios;
 *   - inclusão em lote: N parcelas (1 a 120) com o valor cheio cada; a 1ª vence na data informada e as seguintes no
 *     mês seguinte, no dia escolhido (1 a 31), limitado ao último dia do mês (como o desktop corrigido); todas em
 *     aberto (A), fora de ordem, gravadas numa transação; observação vazia vira "<imóvel 4 dígitos> / <imóvel>-<serviço>";
 *   - alteração não mexe na situação, na parcela nem na ordem de aluguel;
 *   - por situação: A altera e exclui (mesmo já numa ordem de aluguel; a tela avisa); P altera e não exclui (exclua ou
 *     cancele a prévia antes); F não altera nem exclui; C não altera e pode ser excluído;
 *   - lançamento igual (locação, imóvel, serviço, vencimento e valor, fora os cancelados) é aviso: a gravação só segue
 *     com a confirmação da tela (confirmar_duplicidade = 'S');
 *   - exclusão de vários é tudo ou nada (409 com os que impedem e o motivo);
 *   - "Somar na base do IR" (Mais ações): liga SOMA_BASE_IR; não vale para faturado, cancelado nem quem já soma.
 * A empresa do lançamento é a da locação (locacoes.LIG_ID_FILIAL): lançamentos de empresas não liberadas ao usuário
 * não aparecem e respondem "não encontrado". `filtroFilial` é o trecho de filiais.condicao(req, 'L.LIG_ID_FILIAL').
 */

class ErroExtra extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'duplicidade' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SQL = filtros.SQL;
const dataSql = filtros.dataSql;
const publico = filtros.publico;
const VALOR_MAXIMO = 99999999.99; // decimal(10,2)
const MAX_PARCELAS = 120;

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).includes(',') ? String(v).replace(/\./g, '').replace(',', '.') : v);
	return Number.isFinite(n) ? n : NaN;
};
const dataIso = (v) => {
	const t = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t))) return '';
	// 2026-02-31 passa no Date.parse: confere o dia de volta
	const [a, m, d] = t.split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d));
	return data.getUTCMonth() === m - 1 && data.getUTCDate() === d && a >= 1900 && a <= 2200 ? t : '';
};
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sn = (v) => (v === true || ['S', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase()) ? 'S' : 'N');
const tipoImovel = (t) => (String(t || '').toUpperCase() === 'S' ? 'S' : 'B');
const invalido = (problemas) => new ErroExtra('invalido', problemas.join(' '), { erros: problemas });
const nomeDebCre = (d) => (d === 'C' ? 'Cobrança' : 'Desconto');

// ---------------------------------------------------------------- leitura

const CAMPOS_LEITURA = () => `E.ID_CONTROLE codigo, E.LIG_ID_LOCACAO locacao, L.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome,
	L.LIG_ID_LOCATARIO locatario, TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia,
	E.LIG_ID_IMOVEL imovel, E.TIPO_IMOVEL tipo_imovel, ${SQL.imovel()} imovel_nome, E.LIG_ID_SERVICO servico, TRIM(S.APLICACAO) servico_nome,
	${dataSql('E.VENCIMENTO')} vencimento, E.VALOR_EXTRA valor, ${SQL.debCre()} deb_cre, E.OBSERVACAO observacao, E.SITUACAO situacao,
	E.PARCELA parcela, E.REPASSAR repassar, E.SOMA_BASE_IR soma_base_ir, E.SITUACAO_REPASSE situacao_repasse,
	COALESCE(E.LIG_ID_ORDEM, 0) ordem, COALESCE(E.LIG_ID_MVTO_LOCA, 0) movimento,
	${dataSql('E.DATA_CADASTRO')} data_cadastro, ${dataSql('E.DATA_ALTERACAO')} data_alteracao, ${SQL.locacaoSituacao()} locacao_situacao`;

function normalizar(l) {
	return {
		...l,
		codigo: codificar(l.codigo),
		numero: Number(l.codigo) || 0,
		locacao: Number(l.locacao) || 0,
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
		imovel: Number(l.imovel) || 0,
		tipo_imovel: tipoImovel(l.tipo_imovel),
		imovel_nome: l.imovel_nome || '',
		servico: Number(l.servico) || 0,
		servico_nome: l.servico_nome || '',
		valor: Number(l.valor) || 0,
		deb_cre: l.deb_cre === 'C' ? 'C' : 'D',
		observacao: l.observacao || '',
		parcela: Number(l.parcela) || 0,
		repassar: l.repassar === 'S' ? 'S' : 'N',
		soma_base_ir: l.soma_base_ir === 'S' ? 'S' : 'N',
		situacao_repasse: l.situacao_repasse || '',
		ordem: Number(l.ordem) || 0,
		movimento: Number(l.movimento) || 0,
		situacao_nome: filtros.SITUACOES[l.situacao] || l.situacao,
		locacao_situacao: l.locacao_situacao || '',
	};
}

/** Lançamento no formato da tela, ou null (inexistente ou de empresa não liberada). */
async function ler(codigo, filtroFilial = '', transaction) {
	const [l] = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE E.ID_CONTROLE = :codigo ${filtroFilial}`, { codigo }, transaction);
	return l ? normalizar(l) : null;
}

async function lerOuFalhar(codigo, filtroFilial = '', transaction) {
	const r = await ler(codigo, filtroFilial, transaction);
	if (!r) throw new ErroExtra('nao_encontrado', `Lançamento extra ${codigo} não encontrado.`);
	return r;
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'E.ID_CONTROLE',
	vencimento: 'E.VENCIMENTO',
	locacao: 'E.LIG_ID_LOCACAO',
	locatario: 'locatario_nome',
	imovel: 'imovel_nome',
	servico: 'servico_nome',
	parcela: 'E.PARCELA',
	valor: 'E.VALOR_EXTRA',
	situacao: 'E.SITUACAO',
	repassar: 'E.REPASSAR',
	soma_base_ir: 'E.SOMA_BASE_IR',
	situacao_repasse: 'E.SITUACAO_REPASSE',
	ordem: 'E.LIG_ID_ORDEM',
	deb_cre: 'E.DEB_CRE',
	filial: 'L.LIG_ID_FILIAL',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, E.ID_CONTROLE DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, E.ID_CONTROLE DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: os lançados por último primeiro
	return 'E.ID_CONTROLE DESC';
}

/** Situações pedidas ("A,P,F"): só as válidas; vazio = todas. */
const situacoesPedidas = (v) => [...new Set(String(v || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => filtros.SITUACOES[s]))];

/**
 * Listagem: busca (número da locação ou do lançamento, nome/apelido do locatário, imóvel, serviço — descrição e
 * código — e observação), filtros da barra (situações, cobrança/desconto, período de vencimento, empresa, locação,
 * imóvel, serviço, locatário), filtro avançado, colunas escolhidas, ordem e página. Devolve também os totais de
 * cobranças e de descontos do filtro (separados, como o rodapé do desktop).
 */
async function listar(q, { permitido, filtroFilial = '' }) {
	const where = [`E.ID_CONTROLE <> 0 ${filtroFilial}`];
	const repl = {};
	if (parseInt(q.filial, 10) > 0) { where.push('L.LIG_ID_FILIAL = :filial'); repl.filial = parseInt(q.filial, 10); }
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `E.ID_CONTROLE IN (${ids.join(',')})` : '1 = 0');
	}
	const situacoes = situacoesPedidas(q.situacao);
	if (situacoes.length) where.push(`E.SITUACAO IN (${situacoes.map((s) => `'${s}'`).join(',')})`);
	if (q.deb_cre === 'D' || q.deb_cre === 'C') { where.push(`${SQL.debCre()} = :debCre`); repl.debCre = q.deb_cre; }
	if (dataIso(q.inicio)) { where.push('E.VENCIMENTO >= :inicio'); repl.inicio = dataIso(q.inicio); }
	if (dataIso(q.fim)) { where.push('E.VENCIMENTO <= :fim'); repl.fim = dataIso(q.fim); }
	for (const [param, coluna] of [['locacao', 'E.LIG_ID_LOCACAO'], ['imovel', 'E.LIG_ID_IMOVEL'], ['servico', 'E.LIG_ID_SERVICO'], ['locatario', 'L.LIG_ID_LOCATARIO']]) {
		if (parseInt(q[param], 10) > 0) { where.push(`${coluna} = :${param}`); repl[param] = parseInt(q[param], 10); }
	}

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['C.NOME LIKE :texto', 'C.APELIDO LIKE :texto', 'S.APLICACAO LIKE :texto',
			`COALESCE(${SQL.imovel()}, '') LIKE :texto`, 'E.OBSERVACAO LIKE :texto'];
		if (/^\d+$/.test(texto)) {
			// Número: locação, lançamento, serviço ou imóvel (o desktop busca pelos códigos)
			busca.push('E.LIG_ID_LOCACAO = :numeroBusca', 'E.LIG_ID_SERVICO = :numeroBusca', 'E.LIG_ID_IMOVEL = :numeroBusca', 'E.ID_CONTROLE = :codigoBusca');
			repl.numeroBusca = Number(texto);
			repl.codigoBusca = codigoReal(texto);
		}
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
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(IF(${SQL.debCre()} = 'C', E.VALOR_EXTRA, 0)) cobrancas,
		SUM(IF(${SQL.debCre()} = 'D', E.VALOR_EXTRA, 0)) descontos FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const totais = { total: Number(t.total) || 0, cobrancas: Number(t.cobrancas) || 0, descontos: Number(t.descontos) || 0 };
	if (q.somente_total === '1') return totais;

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { ...totais, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- locação e imóveis (formulário e busca)

/**
 * Dados da locação para o formulário (GET /locacao_extra/locacao/:numero): locatário, empresa, situação, vigência e
 * os imóveis dela (box ativo ou o imóvel atual do lançamento em edição, como o combo do desktop).
 * Locação de empresa não liberada responde "não encontrada".
 */
async function dadosLocacao(numeroLocacao, { filtroFilial = '', incluir = 0, incluirTipo = 'B' } = {}) {
	const numeroReal = parseInt(numeroLocacao, 10) || 0;
	if (numeroReal <= 0) throw new ErroExtra('invalido', 'Informe o número da locação.', { erros: ['Informe o número da locação.'] });
	const [l] = await consultar(`SELECT L.ID_LOCACAO numero, L.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome, L.LIG_ID_LOCATARIO locatario,
		TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia, ${SQL.locacaoSituacao()} situacao, ${SQL.locacaoAprovada()} aprovada,
		${dataSql('L.DATA_VIGENCIA_INICIAL')} vigencia_inicial, ${dataSql('L.DATA_VIGENCIA_FINAL')} vigencia_final
		FROM locacoes L LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
		WHERE L.ID_LOCACAO = :numero ${filtroFilial}`, { numero: numeroReal });
	if (!l) throw new ErroExtra('nao_encontrado', `Locação ${numeroReal} não encontrada nas empresas liberadas para você.`);
	const atual = parseInt(incluir, 10) || 0;
	const imoveis = await consultar(`SELECT li.LIG_ID_IMOVEL imovel, li.TIPO_IMOVEL tipo_imovel,
		IF(li.TIPO_IMOVEL = 'S', (SELECT TRIM(s.IDENTIFICACAO) FROM box_subbox s WHERE s.ID_SUBBOX = li.LIG_ID_IMOVEL),
			(SELECT TRIM(b.NUMERO) FROM boxes b WHERE b.ID_BOX = li.LIG_ID_IMOVEL)) nome,
		IF(li.TIPO_IMOVEL = 'S', 'S', COALESCE((SELECT IF(b.ATIVO = 'True', 'S', 'N') FROM boxes b WHERE b.ID_BOX = li.LIG_ID_IMOVEL), 'N')) ativo
		FROM locacao_imoveis li WHERE li.LIG_ID_LOCACAO = :numero ORDER BY nome, li.LIG_ID_IMOVEL`, { numero: numeroReal });
	return {
		numero: Number(l.numero),
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
		situacao: l.situacao,
		aprovada: l.aprovada,
		vigencia_inicial: l.vigencia_inicial,
		vigencia_final: l.vigencia_final,
		imoveis: imoveis
			.map((i) => ({ imovel: Number(i.imovel), tipo_imovel: tipoImovel(i.tipo_imovel), nome: i.nome || '', ativo: i.ativo === 'S' ? 'S' : 'N' }))
			.filter((i) => i.ativo === 'S' || (i.imovel === atual && i.tipo_imovel === tipoImovel(incluirTipo))),
	};
}

// ---------------------------------------------------------------- validação

/** Datas das parcelas: a 1ª na data informada; as seguintes no mês seguinte, no dia escolhido (até o último dia do mês). */
function datasDasParcelas(primeira, quantidade, dia) {
	const [ano, mes] = primeira.split('-').map(Number);
	const datas = [primeira];
	for (let i = 1; i < quantidade; i++) {
		const alvo = new Date(Date.UTC(ano, mes - 1 + i, 1));
		const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
		alvo.setUTCDate(Math.min(dia, ultimo));
		datas.push(alvo.toISOString().slice(0, 10));
	}
	return datas;
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo, { novo }) {
	const problemas = [];
	const locacao = parseInt(corpo.locacao, 10) || 0;
	if (locacao <= 0) problemas.push('Informe a locação.');
	const imovel = parseInt(corpo.imovel, 10) || 0;
	if (imovel <= 0) problemas.push('Escolha o imóvel da locação.');
	const servico = parseInt(corpo.servico, 10) || 0;
	if (servico <= 0) problemas.push('Informe o serviço.');
	const vencimento = dataIso(corpo.vencimento);
	if (!vencimento) problemas.push(novo ? 'Informe o vencimento da primeira parcela.' : 'Informe o vencimento.');
	const debCre = String(corpo.deb_cre || '').toUpperCase();
	if (!['D', 'C'].includes(debCre)) problemas.push('Escolha se o lançamento é cobrança ou desconto ao locatário.');
	const valor = numero(corpo.valor);
	if (Number.isNaN(valor) || valor <= 0) problemas.push('Informe o valor do serviço (maior que zero).');
	else if (valor > VALOR_MAXIMO) problemas.push('O valor é maior que o permitido (99.999.999,99).');
	for (const [campo, rotulo] of [['repassar', 'Repassar ao proprietário'], ['soma_base_ir', 'Somar na base do IR']]) {
		const v = corpo[campo];
		if (v !== undefined && v !== null && v !== '' && typeof v !== 'boolean' && !['S', 'N'].includes(String(v).toUpperCase())) {
			problemas.push(`${rotulo}: use S ou N.`);
		}
	}
	const observacao = String(corpo.observacao ?? '').trim();
	if (observacao.length > 255) problemas.push('A observação tem no máximo 255 caracteres.');
	let parcelas = 1;
	let dia = 0;
	if (novo) {
		parcelas = corpo.parcelas === undefined || corpo.parcelas === '' ? 1 : Number(corpo.parcelas);
		if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > MAX_PARCELAS) problemas.push(`A quantidade de parcelas deve ficar entre 1 e ${MAX_PARCELAS}.`);
		dia = corpo.dia_vencimento === undefined || corpo.dia_vencimento === '' ? (vencimento ? Number(vencimento.slice(8, 10)) : 0) : Number(corpo.dia_vencimento);
		if (parcelas > 1 && (!Number.isInteger(dia) || dia < 1 || dia > 31)) problemas.push('O dia do vencimento das parcelas seguintes deve ficar entre 1 e 31.');
	}
	return {
		dados: {
			locacao, imovel, tipo_imovel: tipoImovel(corpo.tipo_imovel), servico, vencimento, deb_cre: debCre,
			valor: Math.round(valor * 100) / 100, repassar: sn(corpo.repassar), soma_base_ir: sn(corpo.soma_base_ir), observacao,
			parcelas, dia_vencimento: dia, confirmar_duplicidade: sn(corpo.confirmar_duplicidade) === 'S',
		},
		problemas,
	};
}

/**
 * Confere a locação, o imóvel e o serviço no banco. Devolve os dados com os nomes (imóvel, serviço, locação).
 * antes: o lançamento em alteração (vale a locação já gravada mesmo inativa, o imóvel gravado mesmo inativo e o
 * serviço gravado mesmo inativo).
 */
async function validar(corpo, { novo, antes = null, filtroFilial = '' }) {
	const { dados, problemas } = lerDados(corpo || {}, { novo });
	let locacao = null;
	if (dados.locacao > 0) {
		const [l] = await consultar(`SELECT L.ID_LOCACAO numero, L.ATIVO ativo, ${SQL.locacaoSituacao()} situacao FROM locacoes L
			WHERE L.ID_LOCACAO = :numero ${filtroFilial}`, { numero: dados.locacao });
		const mesmaLocacao = antes && antes.locacao === dados.locacao;
		if (!l) problemas.push(`Locação ${dados.locacao} não encontrada nas empresas liberadas para você.`);
		else if (l.situacao !== 'A' && !mesmaLocacao) problemas.push(`A locação ${dados.locacao} está ${l.situacao === 'C' ? 'cancelada' : 'inativa'}: não recebe lançamentos novos.`);
		else locacao = l;
	}
	let imovelNome = '';
	if (locacao && dados.imovel > 0) {
		const [i] = await consultar(`SELECT li.TIPO_IMOVEL tipo,
			IF(li.TIPO_IMOVEL = 'S', (SELECT TRIM(s.IDENTIFICACAO) FROM box_subbox s WHERE s.ID_SUBBOX = li.LIG_ID_IMOVEL),
				(SELECT TRIM(b.NUMERO) FROM boxes b WHERE b.ID_BOX = li.LIG_ID_IMOVEL)) nome,
			IF(li.TIPO_IMOVEL = 'S', 'S', COALESCE((SELECT IF(b.ATIVO = 'True', 'S', 'N') FROM boxes b WHERE b.ID_BOX = li.LIG_ID_IMOVEL), 'N')) ativo
			FROM locacao_imoveis li WHERE li.LIG_ID_LOCACAO = :locacao AND li.LIG_ID_IMOVEL = :imovel AND li.TIPO_IMOVEL = :tipo`,
		{ locacao: dados.locacao, imovel: dados.imovel, tipo: dados.tipo_imovel });
		const mesmoImovel = antes && antes.locacao === dados.locacao && antes.imovel === dados.imovel && antes.tipo_imovel === dados.tipo_imovel;
		if (!i) problemas.push(`O imóvel ${dados.imovel} não pertence à locação ${dados.locacao}.`);
		else if (i.ativo !== 'S' && !mesmoImovel) problemas.push(`O imóvel ${i.nome || dados.imovel} está inativo.`);
		else imovelNome = i.nome || '';
	}
	let servicoNome = '';
	if (dados.servico > 0) {
		const [s] = await consultar(`SELECT TRIM(APLICACAO) nome, ATIVO ativo FROM ${publico()}.cad_serv WHERE CODIGO = :c`, { c: dados.servico });
		if (!s) problemas.push(`Serviço ${dados.servico} não encontrado no cadastro de serviços.`);
		else if (s.ativo === 'N' && !(antes && antes.servico === dados.servico)) problemas.push(`O serviço ${dados.servico} - ${s.nome || ''} está inativo.`);
		else servicoNome = s.nome || '';
	}
	if (problemas.length) throw invalido(problemas);
	return { ...dados, imovel_nome: imovelNome, servico_nome: servicoNome };
}

/** Observação do desktop quando a tela não informa: "0012 / LOJA 12-TAXA DE LIXO". */
const observacaoPadrao = (d) => `${String(d.imovel).padStart(4, '0')} / ${d.imovel_nome || d.imovel}-${d.servico_nome || d.servico}`.slice(0, 255);

/** Lançamentos iguais (locação, imóvel, serviço, vencimento e valor), fora os cancelados e o próprio. */
async function iguais(d, vencimentos, ignorar = 0) {
	const linhas = await consultar(`SELECT ID_CONTROLE codigo, ${dataSql('VENCIMENTO')} vencimento, SITUACAO situacao FROM locacao_extras
		WHERE LIG_ID_LOCACAO = :locacao AND LIG_ID_IMOVEL = :imovel AND TIPO_IMOVEL = :tipo AND LIG_ID_SERVICO = :servico
		AND VENCIMENTO IN (:vencimentos) AND VALOR_EXTRA = :valor AND SITUACAO <> 'C' AND ID_CONTROLE <> :ignorar ORDER BY VENCIMENTO`,
	{ locacao: d.locacao, imovel: d.imovel, tipo: d.tipo_imovel, servico: d.servico, vencimentos, valor: d.valor, ignorar });
	return linhas;
}

/** Aviso de possível duplicidade: 409 'duplicidade' até a tela confirmar. */
function avisarDuplicidade(d, repetidos) {
	if (!repetidos.length || d.confirmar_duplicidade) return repetidos.length
		? [`Já existia lançamento igual (${d.servico_nome || `serviço ${d.servico}`}, ${fmt(d.valor)}) em ${[...new Set(repetidos.map((r) => br(r.vencimento)))].join(', ')}.`]
		: [];
	const datas = [...new Set(repetidos.map((r) => br(r.vencimento)))];
	const mensagem = `Já existe lançamento de ${d.servico_nome || `serviço ${d.servico}`} com o valor ${fmt(d.valor)} para esta locação e imóvel`
		+ ` com vencimento em ${datas.join(', ')} (lançamento${repetidos.length > 1 ? 's' : ''} ${repetidos.map((r) => codificar(r.codigo)).join(', ')}). Confirme se não está repetido.`;
	throw new ErroExtra('duplicidade', mensagem, { duplicidade: true, repetidos: repetidos.map((r) => ({ codigo: codificar(r.codigo), vencimento: r.vencimento, situacao: r.situacao })) });
}

// ---------------------------------------------------------------- gravação

/**
 * Inclui as parcelas do lançamento (todas numa transação). Devolve { registros, avisos }.
 * Com lançamento igual já gravado, responde 'duplicidade' até a tela confirmar (confirmar_duplicidade = 'S').
 */
async function incluir(corpo, { filtroFilial = '' } = {}) {
	const d = await validar(corpo, { novo: true, filtroFilial });
	const datas = datasDasParcelas(d.vencimento, d.parcelas, d.dia_vencimento);
	const avisos = avisarDuplicidade(d, await iguais(d, datas));
	const observacao = d.observacao || observacaoPadrao(d);
	const criados = await principal.transaction(async (transaction) => {
		const codigos = [];
		for (let i = 0; i < datas.length; i++) {
			const [id] = await principal.query(`INSERT INTO locacao_extras (LIG_ID_LOCACAO, LIG_ID_IMOVEL, TIPO_IMOVEL, LIG_ID_SERVICO, VENCIMENTO, VALOR_EXTRA,
				OBSERVACAO, SITUACAO, LIG_ID_ORDEM, DEB_CRE, REPASSAR, DATA_CADASTRO, DATA_ALTERACAO, LIG_ID_MVTO_LOCA, LIG_ID_PLANO_FINANCEIRO,
				SOMA_BASE_IR, SITUACAO_REPASSE, PARCELA)
				VALUES (:locacao, :imovel, :tipo, :servico, :vencimento, :valor, :observacao, 'A', 0, :debCre, :repassar, :hoje, :hoje, 0, 0,
				:somaIr, 'A', :parcela)`, {
				replacements: {
					locacao: d.locacao, imovel: d.imovel, tipo: d.tipo_imovel, servico: d.servico, vencimento: datas[i], valor: d.valor,
					observacao, debCre: d.deb_cre, repassar: d.repassar, hoje: hoje(), somaIr: d.soma_base_ir, parcela: i + 1,
				},
				type: QueryTypes.INSERT, transaction,
			});
			codigos.push(Number(id) || 0);
		}
		return codigos;
	});
	const registros = await Promise.all(criados.map((c) => lerOuFalhar(c)));
	return { registros, avisos };
}

/** Situação que impede alterar (faturado ou cancelado). */
function bloqueioAlterar(r) {
	if (r.situacao === 'F') return `O lançamento ${r.codigo} já foi faturado definitivamente e não pode ser alterado.`;
	if (r.situacao === 'C') return `O lançamento ${r.codigo} foi cancelado e não pode ser alterado.`;
	return '';
}

/** Situação que impede excluir (prévia ou faturado). */
function bloqueioExcluir(r) {
	if (r.situacao === 'F') return 'já foi faturado definitivamente';
	if (r.situacao === 'P') return `está na ordem de faturamento prévia nº ${r.ordem || '?'}; exclua ou cancele a prévia antes`;
	return '';
}

/** Altera um lançamento (não mexe na situação, na parcela nem na ordem). Devolve { antes, depois, avisos }. */
async function alterar(id, corpo, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, filtroFilial);
	const motivo = bloqueioAlterar(antes);
	if (motivo) throw invalido([motivo]);
	const d = await validar(corpo, { novo: false, antes, filtroFilial });
	const avisos = avisarDuplicidade(d, await iguais(d, [d.vencimento], codigo));
	const [, meta] = await executar(`UPDATE locacao_extras SET LIG_ID_LOCACAO = :locacao, LIG_ID_IMOVEL = :imovel, TIPO_IMOVEL = :tipo,
		LIG_ID_SERVICO = :servico, VENCIMENTO = :vencimento, VALOR_EXTRA = :valor, DEB_CRE = :debCre, REPASSAR = :repassar,
		SOMA_BASE_IR = :somaIr, OBSERVACAO = :observacao, DATA_ALTERACAO = :hoje
		WHERE ID_CONTROLE = :codigo AND SITUACAO IN ('A', 'P')`, {
		locacao: d.locacao, imovel: d.imovel, tipo: d.tipo_imovel, servico: d.servico, vencimento: d.vencimento, valor: d.valor,
		debCre: d.deb_cre, repassar: d.repassar, somaIr: d.soma_base_ir, observacao: d.observacao, hoje: hoje(), codigo,
	});
	if (meta && meta.affectedRows === 0) {
		// Nada gravado: a situação pode ter mudado entre a leitura e a gravação (ex.: faturado pelo desktop)
		const agora = await lerOuFalhar(codigo, filtroFilial);
		const motivoAgora = bloqueioAlterar(agora);
		if (motivoAgora) throw invalido([motivoAgora]);
	}
	return { antes, depois: await lerOuFalhar(codigo), avisos };
}

const descrever = (r) => `${r.servico_nome || `serviço ${r.servico}`} venc. ${br(r.vencimento)} (parcela ${r.parcela}), locação ${r.locacao}, imóvel ${r.imovel_nome || r.imovel}`;

/** Exclui os lançamentos informados, tudo ou nada (409 com os que estão em prévia ou faturados). Devolve os excluídos. */
async function excluir(ids, { filtroFilial = '' } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroExtra('invalido', 'Informe os lançamentos a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c, filtroFilial)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => r.numero));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroExtra('nao_encontrado', `Lançamento(s) não encontrado(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);

	const bloqueados = registros.filter((r) => bloqueioExcluir(r)).map((r) => ({
		codigo: r.codigo,
		nome: `Lançamento ${r.codigo} - ${descrever(r)}`,
		usos: [bloqueioExcluir(r)],
	}));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroExtra('em_uso', `Nenhum lançamento foi excluído. Não podem ser excluídos: ${lista}. Desmarque esses lançamentos e exclua os demais.`, { bloqueados });
	}
	await executar("DELETE FROM locacao_extras WHERE ID_CONTROLE IN (:codigos) AND SITUACAO NOT IN ('F', 'P')", { codigos });
	return registros;
}

/** Mais ações > Somar na base do IR: liga SOMA_BASE_IR (em aberto ou prévia). Devolve { antes, depois }. */
async function somarBaseIr(id, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, filtroFilial);
	if (antes.situacao === 'F') throw invalido([`O lançamento ${antes.codigo} já foi faturado definitivamente.`]);
	if (antes.situacao === 'C') throw invalido([`O lançamento ${antes.codigo} foi cancelado.`]);
	if (antes.soma_base_ir === 'S') throw invalido([`O lançamento ${antes.codigo} já está configurado para somar na base do IR.`]);
	await executar("UPDATE locacao_extras SET SOMA_BASE_IR = 'S', DATA_ALTERACAO = :hoje WHERE ID_CONTROLE = :codigo AND SITUACAO IN ('A', 'P')", { codigo, hoje: hoje() });
	return { antes, depois: await lerOuFalhar(codigo) };
}

// ---------------------------------------------------------------- prévia

/** Resumo para a prévia: o lançamento, a locação (vigência, situação) e a ordem de aluguel. */
async function resumo(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, filtroFilial);
	const [locacao] = await consultar(`SELECT L.ID_LOCACAO numero, ${dataSql('L.DATA_VIGENCIA_INICIAL')} vigencia_inicial,
		${dataSql('L.DATA_VIGENCIA_FINAL')} vigencia_final, ${SQL.locacaoSituacao()} situacao, ${SQL.locacaoAprovada()} aprovada
		FROM locacoes L WHERE L.ID_LOCACAO = :l`, { l: r.locacao });
	const [ordem] = r.ordem ? await consultar(`SELECT ID_ORDEM codigo, TRIM(DESCRICAO) descricao, SITUACAO situacao,
		${dataSql('VENCIMENTO_INICIAL')} vencimento_inicial, ${dataSql('VENCIMENTO_FINAL')} vencimento_final,
		${dataSql('DATA_FATURAMENTO')} faturamento FROM ordens_locacao_parcelas WHERE ID_ORDEM = :o`, { o: r.ordem }).catch(() => []) : [];
	return {
		...r,
		locacao_dados: locacao ? { ...locacao, numero: Number(locacao.numero) } : null,
		ordem_dados: ordem ? { ...ordem, codigo: Number(ordem.codigo), descricao: ordem.descricao || '', situacao_nome: filtros.SITUACOES[ordem.situacao] || ordem.situacao } : null,
	};
}

module.exports = {
	ErroExtra, listar, ler, lerOuFalhar, incluir, alterar, excluir, somarBaseIr, resumo, dadosLocacao, descrever,
	datasDasParcelas, codigoReal, br, fmt, nomeDebCre,
};
