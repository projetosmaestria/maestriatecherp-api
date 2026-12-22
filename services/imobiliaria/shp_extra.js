const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/shp_extra_filtros');
const { datasDasParcelas } = require('./locacao_extra');

/*
 * Shopping > Extras (SAX desktop: SHOPPING/u_consultaExtrasCondominio.pas, u_cadastroExtrasCondominio.pas e
 * u_cadastroLotesExtrasCondominio.pas): regras, sem HTTP. Decisões em docs/shopping/README.md.
 *   - uma inclusão serve para um ou vários boxes, cada um com o seu valor, em uma ou mais parcelas; o valor se repete em
 *     cada parcela e tudo vai para um lote só, numerado aqui, dentro da transação;
 *   - parcelas no dia escolhido; nos meses mais curtos, no último dia;
 *   - tipo escolhido pelo usuário: C (condomínio), P (publicidade) ou M (individual, fora das ordens). O I antigo é lido como M;
 *   - DEB_CRE = 'C' é crédito e abate: débitos, créditos e saldo sempre em totais separados;
 *   - alterar e excluir só o que está em aberto (nem em ordem, nem em nota); excluir é tudo ou nada, um a um ou o lote;
 *   - alterar mantém a empresa, o número, o lote, a parcela e a data de cadastro;
 *   - faturar e estornar o extra individual: shp_ordem_faturamento.js, junto com as ordens de faturamento.
 * `filtroFilial` é o trecho de filiais.condicao(req, 'X.ID_FILIAL'): extra de empresa não liberada "não existe".
 */

class ErroExtra extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'confirmar' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const { SQL, TIPOS, SITUACOES, dataSql, dataValida, publico } = filtros;
const MAX_PARCELAS = 120;
const MAX_LANCAMENTOS = 600;
const MAX_OBSERVACAO = 255;
const MAX_VALOR = 99999999.99;

/** Código como as buscas devolvem: codificado quando a empresa usa COD_HASHED. */
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agoraHora = () => new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false });
const escaparLike = (t) => String(t).replace(/[\\%_]/g, (c) => `\\${c}`);
const dataIso = (v) => {
	const t = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const [a, m, d] = t.split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d));
	return data.getUTCMonth() === m - 1 && data.getUTCDate() === d && a >= 1900 && a <= 2200 ? t : '';
};
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const fmt = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const invalido = (problemas) => new ErroExtra('invalido', problemas.join(' '), { erros: problemas });
const nomeDebCre = (v) => (v === 'C' ? 'Crédito' : 'Débito');

/** Texto que o desktop grava na observação. */
const observacaoPadrao = (box, servico, parcela, parcelas, lote) => `Box: ${box}-${servico} - parcela: ${parcela}/${parcelas}${lote ? ` lote: ${lote}` : ''}`.slice(0, MAX_OBSERVACAO);
const OBSERVACAO_AUTOMATICA = /^Box: .* - parcela: (\d+)\/(\d+)( lote: \d+)?$/;

// ---------------------------------------------------------------- leitura

const CAMPOS_LEITURA = () => `X.ID codigo, X.ID_FILIAL filial, ${SQL.empresa()} empresa_nome, X.LIG_ID_IMOVEL box, X.TIPO_IMOVEL tipo_imovel, ${SQL.box()} box_nome,
	IF(B.ATIVO = 'True', 'S', 'N') box_ativo, X.LIG_ID_SERVICO servico, TRIM(S.APLICACAO) servico_nome, X.VALOR valor, X.DEB_CRE deb_cre, ${SQL.tipo()} tipo,
	${SQL.situacao()} situacao, X.PARCELA parcela, ${dataSql('X.VENCIMENTO')} vencimento, X.OBSERVACAO observacao, ${dataSql('X.DATA_CADASTRO')} data_cadastro,
	COALESCE(X.ID_LOTE, 0) lote, COALESCE(X.ID_ORDEMFATUR, 0) ordem, COALESCE(X.ID_FATUR, 0) nota_codigo, N.NUMERO_NF nota, TRIM(N.SERIE) nota_serie,
	IF(N.CANCELADA = 'S', 'S', 'N') nota_cancelada, LL.ID_LOCACAO locacao, LL.ID_LOCATARIO locatario, TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia`;

function normalizar(l) {
	const box = Number(l.box) || 0;
	return {
		...l,
		codigo: codificar(l.codigo),
		numero: Number(l.codigo) || 0,
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		box,
		box_nome: l.box_nome || (box ? `box excluído (${box})` : 'sem box'),
		box_excluido: l.box_nome ? 'N' : 'S',
		servico: Number(l.servico) || 0,
		servico_nome: l.servico_nome || (Number(l.servico) ? `Serviço ${l.servico}` : 'Sem serviço'),
		valor: Number(l.valor) || 0,
		parcela: Number(l.parcela) || 0,
		observacao: l.observacao || '',
		lote: Number(l.lote) || 0,
		ordem: Number(l.ordem) || 0,
		nota_codigo: Number(l.nota_codigo) || 0,
		nota: l.nota ? String(l.nota) : '',
		nota_serie: l.nota_serie || '',
		locacao: Number(l.locacao) || 0,
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
	};
}

/** Extra no formato da tela, ou null (inexistente ou de empresa não liberada). */
async function ler(codigo, filtroFilial = '', transaction) {
	const [l] = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE X.ID = :codigo ${filtroFilial}`, { codigo }, transaction);
	return l ? normalizar(l) : null;
}

async function lerOuFalhar(codigo, filtroFilial = '', transaction) {
	const r = await ler(codigo, filtroFilial, transaction);
	if (!r) throw new ErroExtra('nao_encontrado', `Extra ${codigo} não encontrado.`);
	return r;
}

/** Por que o extra não pode ser alterado nem excluído; '' quando está em aberto. */
function motivoFechado(r) {
	if (r.situacao === 'F') return r.nota ? `já está na nota ${r.nota}` : `já foi faturado (nota de código ${r.nota_codigo}, que não está mais no cadastro)`;
	if (r.situacao === 'O') return `está na ordem de faturamento ${r.ordem}`;
	return '';
}

const descrever = (r) => `Extra ${r.numero} - ${r.box_nome} - ${r.servico_nome}`;

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'X.ID', vencimento: 'X.VENCIMENTO', box: 'box_nome', servico: 'servico_nome', valor: SQL.saldo(), tipo: 'tipo', filial: 'X.ID_FILIAL', situacao: 'situacao',
	parcela: 'X.PARCELA', lote: 'lote', nota: 'N.NUMERO_NF', ordem: 'ordem',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, X.ID DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, X.ID DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'X.VENCIMENTO DESC, X.ID DESC';
}

const SITUACAO_SQL = {
	A: '(COALESCE(X.ID_FATUR, 0) <= 0 AND COALESCE(X.ID_ORDEMFATUR, 0) <= 0)',
	O: '(COALESCE(X.ID_FATUR, 0) <= 0 AND X.ID_ORDEMFATUR > 0)',
	F: 'X.ID_FATUR > 0',
};

/** Condições dos filtros da tela (listagem, totais e relatório). */
function montarWhere(q, { permitido, filtroFilial }) {
	const where = [`X.ID <> 0 ${filtroFilial}`];
	const repl = {};
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `X.ID IN (${ids.join(',')})` : '1 = 0');
	}
	if (SITUACAO_SQL[q.situacao]) where.push(SITUACAO_SQL[q.situacao]);
	if (TIPOS[q.tipo]) { where.push(q.tipo === 'M' ? "X.TIPO_FATURAMENTO IN ('M', 'I')" : 'X.TIPO_FATURAMENTO = :tipo'); repl.tipo = q.tipo; }
	if (q.deb_cre === 'D' || q.deb_cre === 'C') { where.push('X.DEB_CRE = :debCre'); repl.debCre = q.deb_cre; }
	for (const [param, coluna] of [['filial', 'X.ID_FILIAL'], ['box', 'X.LIG_ID_IMOVEL'], ['servico', 'X.LIG_ID_SERVICO'], ['lote', 'X.ID_LOTE']]) {
		const valor = codigoReal(q[param]);
		if (valor > 0) { where.push(`${coluna} = :${param}`); repl[param] = valor; }
	}
	if (dataIso(q.vencimento_inicio)) { where.push('X.VENCIMENTO >= :vencimentoInicio'); repl.vencimentoInicio = dataIso(q.vencimento_inicio); }
	// Até a data: o extra sem vencimento (0000-00-00) não entra num período
	if (dataIso(q.vencimento_fim)) { where.push(`X.VENCIMENTO <= :vencimentoFim AND ${dataValida('X.VENCIMENTO')}`); repl.vencimentoFim = dataIso(q.vencimento_fim); }

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		const busca = ['B.NUMERO LIKE :texto', 'S.APLICACAO LIKE :texto', 'C.NOME LIKE :texto', 'C.APELIDO LIKE :texto', 'X.OBSERVACAO LIKE :texto'];
		if (/^\d+$/.test(texto)) {
			busca.push('X.ID = :numeroBusca', 'N.NUMERO_NF = :numeroBusca');
			repl.numeroBusca = Number(texto);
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
	return { condicao: where.join(' AND '), repl };
}

/** Débitos, créditos e o saldo (o crédito abate) de uma lista de extras. */
function somar(linhas) {
	const debitos = centavos(linhas.filter((l) => l.deb_cre !== 'C').reduce((t, l) => t + (Number(l.valor) || 0), 0));
	const creditos = centavos(linhas.filter((l) => l.deb_cre === 'C').reduce((t, l) => t + (Number(l.valor) || 0), 0));
	return { debitos, creditos, saldo: centavos(debitos - creditos) };
}

/** Listagem com os totais (débitos, créditos e saldo) de todos os registros dos filtros, não só da página. */
async function listar(q, { permitido, filtroFilial = '' }) {
	const { condicao, repl } = montarWhere(q, { permitido, filtroFilial });
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(IF(X.DEB_CRE = 'C', 0, X.VALOR)) debitos, SUM(IF(X.DEB_CRE = 'C', X.VALOR, 0)) creditos
		FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const total = Number(t && t.total) || 0;
	const debitos = centavos(t && t.debitos);
	const creditos = centavos(t && t.creditos);
	const totais = { debitos, creditos, saldo: centavos(debitos - creditos) };
	if (q.somente_total === '1') return { total, totais };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { total, totais, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- validação

/** Itens { box, valor } da inclusão, sem repetir box. */
function lerItens(valor, problemas) {
	const itens = [];
	for (const i of Array.isArray(valor) ? valor : []) {
		const box = codigoReal(i && i.box);
		if (box <= 0) continue;
		if (itens.some((x) => x.box === box)) { problemas.push(`O box ${box} está repetido na lista.`); continue; }
		itens.push({ box, valor: Number(i.valor) });
	}
	return itens;
}

const valorValido = (v) => Number.isFinite(v) && centavos(v) > 0 && v <= MAX_VALOR;

/** O que a inclusão e a alteração têm em comum. antes: o extra em alteração (o que já estava gravado continua aceito). */
async function validarComum(c, { antes = null, liberadas = null, boxes, transaction }) {
	const problemas = [];
	const d = {
		filial: parseInt(c.filial, 10) || 0,
		servico: codigoReal(c.servico),
		tipo: String(c.tipo || '').trim().toUpperCase(),
		deb_cre: String(c.deb_cre || '').trim().toUpperCase(),
		vencimento: dataIso(c.vencimento),
		observacao: String(c.observacao ?? '').trim(),
	};
	if (d.filial <= 0) problemas.push('Informe a empresa.');
	else if (liberadas && !liberadas.map(Number).includes(d.filial)) problemas.push(`A empresa ${d.filial} não está liberada para você.`);
	else if (!antes || antes.filial !== d.filial) {
		const [e] = await consultar("SELECT FILIAL filial, COALESCE(ATIVO, 'S') ativo FROM empresas WHERE FILIAL = :f", { f: d.filial }, transaction);
		if (!e) problemas.push(`Empresa ${d.filial} não encontrada.`);
		else if (e.ativo === 'N') problemas.push(`A empresa ${d.filial} está inativa.`);
	}
	if (!TIPOS[d.tipo]) problemas.push('Escolha o tipo de cobrança: condomínio, publicidade ou individual.');
	if (!['D', 'C'].includes(d.deb_cre)) problemas.push('Escolha débito ou crédito.');

	let servicoNome = antes && antes.servico === d.servico ? antes.servico_nome : '';
	if (d.servico <= 0) problemas.push('Informe o serviço.');
	else if (!antes || antes.servico !== d.servico) {
		const [s] = await consultar(`SELECT CODIGO codigo, TRIM(APLICACAO) nome, COALESCE(ATIVO, 'S') ativo FROM ${publico()}.cad_serv WHERE CODIGO = :c`, { c: d.servico }, transaction);
		if (!s) problemas.push(`Serviço ${d.servico} não encontrado.`);
		else if (s.ativo === 'N') problemas.push(`O serviço ${s.nome || d.servico} está inativo.`);
		servicoNome = s ? s.nome || '' : '';
	}

	if (!boxes.length) problemas.push(antes ? 'Informe o box.' : 'Informe ao menos um box.');
	const nomes = new Map();
	const conferir = boxes.filter((b) => !(antes && antes.box === b));
	if (antes && boxes.includes(antes.box)) nomes.set(antes.box, antes.box_nome);
	if (conferir.length) {
		const achados = await consultar("SELECT ID_BOX box, TRIM(NUMERO) nome, IF(ATIVO = 'True', 'S', 'N') ativo FROM boxes WHERE ID_BOX IN (:boxes)", { boxes: conferir }, transaction);
		const mapa = new Map(achados.map((b) => [Number(b.box), b]));
		for (const box of conferir) {
			const b = mapa.get(box);
			if (!b) problemas.push(`Box ${box} não encontrado.`);
			else if (b.ativo !== 'S') problemas.push(`O box ${b.nome || box} está inativo.`);
			nomes.set(box, (b && b.nome) || `Box ${box}`);
		}
	}
	if (!d.vencimento) problemas.push(antes ? 'Informe o vencimento.' : 'Informe o vencimento da 1ª parcela.');
	if (d.observacao.length > MAX_OBSERVACAO) problemas.push(`A observação tem no máximo ${MAX_OBSERVACAO} caracteres.`);
	return { d, problemas, nomes, servicoNome };
}

/** Boxes sem locação ativa na empresa: o extra é gravado, mas não há de quem cobrar até haver uma. */
async function avisosDeLocacao(filial, boxes, nomes, transaction) {
	const linhas = await consultar(`SELECT DISTINCT sb.ID_BOX box FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO
		WHERE sl.ATIVO = 'S' AND sl.ID_FILIAL = :filial AND sb.ID_BOX IN (:boxes)`, { filial, boxes }, transaction);
	const com = new Set(linhas.map((l) => Number(l.box)));
	const sem = boxes.filter((b) => !com.has(b)).map((b) => nomes.get(b));
	if (!sem.length) return [];
	const mostrados = sem.slice(0, 10).join(', ') + (sem.length > 10 ? ` e mais ${sem.length - 10}` : '');
	return [`Sem locação ativa nesta empresa: ${mostrados}. O extra só será cobrado quando o box tiver uma.`];
}

/** Extras em aberto iguais aos que vão ser gravados (mesmo box, serviço, vencimento, valor e débito/crédito). */
async function iguais({ filial, servico, deb_cre: debCre }, itens, datas, ignorar, transaction) {
	const linhas = await consultar(`SELECT X.ID codigo, X.LIG_ID_IMOVEL box, X.VALOR valor, ${dataSql('X.VENCIMENTO')} vencimento FROM shp_extras X
		WHERE X.LIG_ID_IMOVEL IN (:boxes) AND X.TIPO_IMOVEL = 'B' AND X.LIG_ID_SERVICO = :servico AND X.ID_FILIAL = :filial AND X.DEB_CRE = :debCre AND X.VENCIMENTO IN (:datas)
			AND X.ID <> :ignorar AND ${SITUACAO_SQL.A}`, { boxes: itens.map((i) => i.box), servico, filial, debCre, datas, ignorar }, transaction);
	return linhas.filter((l) => itens.some((i) => i.box === Number(l.box) && centavos(i.valor) === centavos(l.valor)));
}

function avisarIguais(repetidos, nomes) {
	const linhas = repetidos.slice(0, 5).map((r) => `extra ${r.codigo} (${nomes.get(Number(r.box))}, ${br(r.vencimento)}, R$ ${fmt(r.valor)})`);
	throw new ErroExtra('confirmar', `Já existe lançamento igual em aberto: ${linhas.join('; ')}${repetidos.length > 5 ? `; e mais ${repetidos.length - 5}` : ''}.`,
		{ confirmar: true, quantidade: repetidos.length });
}

// ---------------------------------------------------------------- gravação

const gravarHistorico = (box, historico, usuario, transaction) => executar(`INSERT INTO box_historico (ID_BOX, TIPO_IMOVEL, TIPO_MVTO, HISTORICO, DATA_MVTO, HORA_MVTO, ID_USUARIO)
	VALUES (:box, 'B', 'E', :historico, :hoje, :hora, :usuario)`, { box, historico: String(historico).slice(0, 2000), hoje: hoje(), hora: agoraHora(), usuario: Number(usuario) || 0 }, transaction);

/**
 * Lança o extra: { filial, servico, tipo, deb_cre, itens: [{ box, valor }], parcelas, vencimento, dia_vencimento,
 * observacao, confirmar }. Um registro por box e parcela, todos no mesmo lote, tudo ou nada. Devolve { lote, registros,
 * totais, avisos }.
 */
async function incluir(corpo, { liberadas = null, usuario = 0 } = {}) {
	const c = corpo || {};
	const { codigos, lote, avisos } = await principal.transaction(async (transaction) => {
		const daLista = [];
		const itens = lerItens(c.itens, daLista);
		const { d, problemas, nomes, servicoNome } = await validarComum(c, { liberadas, boxes: itens.map((i) => i.box), transaction });
		problemas.push(...daLista);
		itens.filter((i) => !valorValido(i.valor)).forEach((i) => problemas.push(`Informe o valor do ${nomes.get(i.box) || `box ${i.box}`} (maior que zero).`));
		const parcelas = c.parcelas === undefined || c.parcelas === '' ? 1 : Number(c.parcelas);
		const parcelasValidas = Number.isInteger(parcelas) && parcelas >= 1 && parcelas <= MAX_PARCELAS;
		if (!parcelasValidas) problemas.push(`A quantidade de parcelas deve ser de 1 a ${MAX_PARCELAS}.`);
		const dia = c.dia_vencimento === undefined || c.dia_vencimento === '' ? Number(d.vencimento.slice(8, 10)) : Number(c.dia_vencimento);
		if (parcelasValidas && parcelas > 1 && d.vencimento && !(Number.isInteger(dia) && dia >= 1 && dia <= 31)) problemas.push('O dia do vencimento das demais parcelas deve ser de 1 a 31.');
		if (parcelasValidas && itens.length * parcelas > MAX_LANCAMENTOS) problemas.push(`São ${itens.length * parcelas} lançamentos (boxes x parcelas); o limite por vez é ${MAX_LANCAMENTOS}.`);
		if (problemas.length) throw invalido(problemas);

		const datas = datasDasParcelas(d.vencimento, parcelas, dia);
		// Um lote de cada vez: o último registro fica preso até o fim da transação, e dois usuários não repetem o número
		const [ultimo] = await consultar('SELECT ID_LOTE lote FROM shp_extras ORDER BY ID_LOTE DESC LIMIT 1 FOR UPDATE', {}, transaction);
		if (c.confirmar !== 'S') {
			const repetidos = await iguais(d, itens, datas, 0, transaction);
			if (repetidos.length) avisarIguais(repetidos, nomes);
		}
		const numeroLote = (Number(ultimo && ultimo.lote) || 0) + 1;
		const novos = [];
		for (const item of itens) {
			for (let i = 0; i < datas.length; i++) {
				const [id] = await principal.query(`INSERT INTO shp_extras (LIG_ID_IMOVEL, LIG_ID_SERVICO, VALOR, TIPO_FATURAMENTO, DEB_CRE, TIPO_IMOVEL, ID_FATUR, ID_ORDEMFATUR, PARCELA,
					VENCIMENTO, OBSERVACAO, DATA_CADASTRO, ID_LOTE, ID_USUARIO, ID_FILIAL)
					VALUES (:box, :servico, :valor, :tipo, :debCre, 'B', 0, 0, :parcela, :vencimento, :observacao, :hoje, :lote, :usuario, :filial)`, {
					replacements: {
						box: item.box, servico: d.servico, valor: centavos(item.valor), tipo: d.tipo, debCre: d.deb_cre, parcela: i + 1, vencimento: datas[i],
						observacao: d.observacao || observacaoPadrao(nomes.get(item.box), servicoNome, i + 1, datas.length, numeroLote),
						hoje: hoje(), lote: numeroLote, usuario: Number(usuario) || 0, filial: d.filial,
					},
					type: QueryTypes.INSERT, transaction,
				});
				novos.push(Number(id) || 0);
			}
			await gravarHistorico(item.box, `Extra lançado: ${servicoNome}, ${nomeDebCre(d.deb_cre).toLowerCase()} de R$ ${fmt(item.valor)}${datas.length > 1 ? ` em ${datas.length} parcelas, a partir de ${br(datas[0])}` : `, vencimento ${br(datas[0])}`}. Lote: ${numeroLote}`, usuario, transaction);
		}
		return { codigos: novos, lote: numeroLote, avisos: await avisosDeLocacao(d.filial, itens.map((i) => i.box), nomes, transaction) };
	});
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE X.ID IN (:codigos) ORDER BY X.ID`, { codigos });
	const registros = linhas.map(normalizar);
	return { lote, registros, totais: somar(registros), avisos };
}

const travar = (codigos, transaction) => consultar('SELECT ID codigo FROM shp_extras WHERE ID IN (:codigos) FOR UPDATE', { codigos }, transaction);

/** Altera um extra em aberto. Devolve { antes, depois, avisos }. */
async function alterar(id, corpo, { filtroFilial = '', liberadas = null, usuario = 0 } = {}) {
	const c = corpo || {};
	const codigo = codigoReal(id);
	const { antes, avisos } = await principal.transaction(async (transaction) => {
		await travar([codigo], transaction);
		const atual = await lerOuFalhar(codigo, filtroFilial, transaction);
		const motivo = motivoFechado(atual);
		if (motivo) throw new ErroExtra('em_uso', `O extra ${codigo} não pode ser alterado: ${motivo}.`);
		const box = codigoReal(c.box);
		const valor = Number(c.valor);
		const { d, problemas, nomes, servicoNome } = await validarComum({ ...c, filial: atual.filial }, { antes: atual, liberadas, boxes: box > 0 ? [box] : [], transaction });
		if (!valorValido(valor)) problemas.push('Informe o valor (maior que zero).');
		if (problemas.length) throw invalido(problemas);
		if (c.confirmar !== 'S') {
			const repetidos = await iguais(d, [{ box, valor }], [d.vencimento], codigo, transaction);
			if (repetidos.length) avisarIguais(repetidos, nomes);
		}
		// A observação automática acompanha o box e o serviço; a digitada fica como está
		const automatica = (d.observacao === atual.observacao && OBSERVACAO_AUTOMATICA.exec(atual.observacao)) || null;
		const observacao = automatica ? observacaoPadrao(nomes.get(box), servicoNome, automatica[1], automatica[2], atual.lote)
			: d.observacao || observacaoPadrao(nomes.get(box), servicoNome, atual.parcela || 1, atual.parcela || 1, atual.lote);
		await executar(`UPDATE shp_extras SET LIG_ID_IMOVEL = :box, LIG_ID_SERVICO = :servico, VALOR = :valor, TIPO_FATURAMENTO = :tipo, DEB_CRE = :debCre,
			VENCIMENTO = :vencimento, OBSERVACAO = :observacao WHERE ID = :codigo`, {
			box, servico: d.servico, valor: centavos(valor), tipo: d.tipo, debCre: d.deb_cre, vencimento: d.vencimento, observacao, codigo,
		}, transaction);
		await gravarHistorico(box, `Extra ${codigo} alterado: ${servicoNome}, ${nomeDebCre(d.deb_cre).toLowerCase()} de R$ ${fmt(valor)}, vencimento ${br(d.vencimento)}`, usuario, transaction);
		if (box !== atual.box && atual.box) await gravarHistorico(atual.box, `Extra ${codigo} passou para o ${nomes.get(box)}`, usuario, transaction);
		return { antes: atual, avisos: await avisosDeLocacao(d.filial, [box], nomes, transaction) };
	});
	return { antes, depois: await lerOuFalhar(codigo), avisos };
}

/** Exclui os registros já lidos e travados, se todos estiverem em aberto (409 com os que não estão). */
async function excluirRegistros(registros, usuario, transaction) {
	const bloqueados = registros.map((r) => ({ codigo: r.codigo, nome: descrever(r), usos: [motivoFechado(r)] })).filter((b) => b.usos[0]);
	if (bloqueados.length) {
		throw new ErroExtra('em_uso', `Nenhum extra foi excluído. Não podem ser excluídos: ${bloqueados.slice(0, 10).map((b) => `${b.nome}: ${b.usos[0]}`).join('; ')}${bloqueados.length > 10 ? `; e mais ${bloqueados.length - 10}` : ''}.`, { bloqueados });
	}
	await executar('DELETE FROM shp_extras WHERE ID IN (:codigos)', { codigos: registros.map((r) => r.numero) }, transaction);
	const porBox = new Map();
	registros.filter((r) => r.box && r.tipo_imovel !== 'S').forEach((r) => porBox.set(r.box, [...(porBox.get(r.box) || []), r]));
	for (const [box, lista] of porBox) {
		const { saldo } = somar(lista);
		await gravarHistorico(box, lista.length === 1
			? `Extra ${lista[0].numero} excluído: ${lista[0].servico_nome}, ${nomeDebCre(lista[0].deb_cre).toLowerCase()} de R$ ${fmt(lista[0].valor)}`
			: `${lista.length} extras excluídos (${lista.slice(0, 20).map((r) => r.numero).join(', ')}${lista.length > 20 ? '...' : ''}), saldo de R$ ${fmt(saldo)}`, usuario, transaction);
	}
	return registros;
}

/** Exclui os extras informados (números separados por vírgula), tudo ou nada. Devolve os excluídos. */
async function excluir(ids, { filtroFilial = '', usuario = 0 } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((x) => x > 0))];
	if (!codigos.length) throw new ErroExtra('invalido', 'Informe os extras a excluir.');
	return principal.transaction(async (transaction) => {
		await travar(codigos, transaction);
		const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE X.ID IN (:codigos) ${filtroFilial} ORDER BY X.ID`, { codigos }, transaction);
		const registros = linhas.map(normalizar);
		const faltando = codigos.filter((x) => !registros.some((r) => r.numero === x));
		if (faltando.length) throw new ErroExtra('nao_encontrado', `Extra(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);
		return excluirRegistros(registros, usuario, transaction);
	});
}

/** Extras de um lote, para conferir antes de excluir. `fora`: quantos são de empresa não liberada ao usuário. */
async function lerLote(numero, { filtroFilial = '', transaction } = {}) {
	const lote = parseInt(numero, 10) || 0;
	if (lote <= 0) throw new ErroExtra('invalido', 'Informe o lote.');
	const [t] = await consultar('SELECT COUNT(*) total FROM shp_extras WHERE ID_LOTE = :lote', { lote }, transaction);
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE X.ID_LOTE = :lote ${filtroFilial} ORDER BY X.ID`, { lote }, transaction);
	if (!linhas.length) throw new ErroExtra('nao_encontrado', `Lote ${lote} não encontrado.`);
	const registros = linhas.map(normalizar);
	return {
		lote, registros, quantidade: registros.length, fora: (Number(t && t.total) || 0) - registros.length, totais: somar(registros),
		boxes: [...new Set(registros.map((r) => r.box_nome))], fechados: registros.filter((r) => r.situacao !== 'A').length,
	};
}

/** Exclui o lote inteiro, tudo ou nada. */
async function excluirLote(numero, { filtroFilial = '', usuario = 0 } = {}) {
	const lote = parseInt(numero, 10) || 0;
	return principal.transaction(async (transaction) => {
		if (lote > 0) await consultar('SELECT ID codigo FROM shp_extras WHERE ID_LOTE = :lote FOR UPDATE', { lote }, transaction);
		const l = await lerLote(lote, { filtroFilial, transaction });
		if (l.fora) throw new ErroExtra('em_uso', `O lote ${lote} não foi excluído: ele tem ${l.fora} extra(s) de empresa não liberada para você.`);
		return excluirRegistros(l.registros, usuario, transaction);
	});
}

// ---------------------------------------------------------------- prévia e relatório

/** Resumo para a prévia: o extra, o contato do locatário atual, o cliente da nota (com 033.01) e os números do lote. */
async function resumo(id, { filtroFilial = '', verNota = false } = {}) {
	const r = await lerOuFalhar(codigoReal(id), filtroFilial);
	const [contato] = r.locatario ? await consultar(`SELECT TRIM(CPF) documento, TRIM(TELEFONE_COM) telefone, TRIM(CELULAR) celular, TRIM(EMAIL) email, TRIM(CIDADE) cidade, TRIM(ESTADO) estado
		FROM ${publico()}.cad_clie WHERE CODIGO = :c`, { c: r.locatario }) : [];
	const lote = r.lote ? await lerLote(r.lote, { filtroFilial }) : null;
	const [nota] = r.nota && verNota ? await consultar(`SELECT ${dataSql('N.DATA_EMISSAO')} emissao, N.TOTAL_NF valor, TRIM(c.NOME) cliente_nome FROM cad_nf N
		LEFT JOIN ${publico()}.cad_clie c ON c.CODIGO = N.CODIGO_CLI_FOR WHERE N.CODIGO = :c`, { c: r.nota_codigo }) : [];
	return {
		...r,
		contato: contato || null,
		dados_nota: nota ? { ...nota, valor: Number(nota.valor) || 0 } : null,
		dados_lote: lote && { quantidade: lote.quantidade, boxes: lote.boxes.length, fechados: lote.fechados, totais: lote.totais },
		motivo_fechado: motivoFechado(r),
	};
}

const MODELOS = {
	box: 'box_nome, vencimento, codigo',
	servico: 'servico_nome, box_nome, vencimento, codigo',
	locatario: 'locatario_nome, box_nome, vencimento, codigo',
	proprietario: 'proprietario_nome, box_nome, vencimento, codigo',
};

/** Relatório de extras (179.04) na ordem do modelo, com os filtros da tela. */
async function relatorio(q, { permitido, filtroFilial = '' }) {
	const modelo = MODELOS[q.modelo] ? q.modelo : 'box';
	const { condicao, repl } = montarWhere(q, { permitido, filtroFilial });
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()}, ${SQL.proprietarioCodigo()} proprietario, COALESCE(${SQL.proprietario()}, '') proprietario_nome
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${MODELOS[modelo]}`, repl);
	const data = linhas.map((l) => ({ ...normalizar(l), proprietario: Number(l.proprietario) || 0 }));
	return { modelo, total: data.length, totais: somar(data), data };
}

module.exports = {
	ErroExtra, listar, ler, lerOuFalhar, incluir, alterar, excluir, lerLote, excluirLote, resumo, relatorio, descrever, somar, codigoReal, br, fmt, nomeDebCre, TIPOS, SITUACOES,
};
