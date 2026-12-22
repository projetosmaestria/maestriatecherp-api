const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/shp_locacao_filtros');
const boxLocado = require('./box_locado');

/*
 * Shopping > Locações (SAX desktop: SHOPPING/u_consultaLocacoesCondominio.pas, u_cadastroLocacaoCondominio.pas,
 * uLocacaoCondominio.pas e uLocacaoCondominioBox.pas): regras, sem HTTP. Decisões em docs/shopping/README.md.
 *   - uma locação ativa por box e empresa (uma empresa cobra o condomínio e a outra a publicidade);
 *   - empresa, locatário, início e ao menos um box obrigatórios; término opcional (gravado '0000-00-00'); término
 *     vencido só avisa: a cobrança segue enquanto a locação estiver ativa;
 *   - locatário inativo não entra em locação nova nem na troca; a existente segue, com aviso;
 *   - a empresa não muda depois que a locação entrou numa ordem de faturamento;
 *   - inativar com título em aberto do locatário naquela empresa pede confirmação (409 'confirmar');
 *   - exclusão tudo ou nada, só sem ordem, prévia, extra ou título;
 *   - boxes.STATUS_LOCACAO acompanha (services/imobiliaria/box_locado.js) e box_historico recebe os textos do desktop,
 *     sempre no box certo.
 * `filtroFilial` é o trecho de filiais.condicao(req, 'L.ID_FILIAL'): locação de empresa não liberada "não existe".
 */

class ErroLocacao extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'confirmar' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const { SQL, dataSql, publico, financeiro } = filtros;
const SEM_DATA = '0000-00-00';
const MAX_BOXES = 200;
const MAX_OBSERVACAO = 5000;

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
const sn = (v) => (v === true || ['S', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase()) ? 'S' : 'N');
const invalido = (problemas) => new ErroLocacao('invalido', problemas.join(' '), { erros: problemas });
const lista = (itens) => (itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : itens[0] || '');

// ---------------------------------------------------------------- leitura

const CAMPOS_LEITURA = () => `L.ID_LOCACAO codigo, L.ID_FILIAL filial, ${SQL.empresa()} empresa_nome, L.ID_LOCATARIO locatario,
	TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia, TRIM(C.CPF) locatario_documento, ${SQL.locatarioAtivo()} locatario_ativo,
	L.ATIVO ativo, L.AGRUPAR_BOLETO agrupar_boleto, L.OBSERVACAO observacao, ${dataSql('L.DATA_INICIO')} inicio,
	DATE_FORMAT(${SQL.termino()}, '%Y-%m-%d') termino, ${SQL.vencida()} vencida, ${SQL.boxes()} boxes_nomes,
	${dataSql('L.DATA_CADASTRO')} data_cadastro, ${dataSql('L.DATA_ALTERACAO')} data_alteracao`;

function normalizar(l) {
	return {
		...l,
		codigo: codificar(l.codigo),
		numero: Number(l.codigo) || 0,
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
		locatario_documento: l.locatario_documento || '',
		ativo: l.ativo === 'S' ? 'S' : 'N',
		agrupar_boleto: l.agrupar_boleto === 'S' ? 'S' : 'N',
		observacao: l.observacao || '',
		boxes_nomes: l.boxes_nomes || '',
	};
}

/** Boxes da locação com o proprietário principal atual (o gravado na locação pode estar desatualizado). */
async function boxesDa(codigo, transaction) {
	const linhas = await consultar(`SELECT sb.ID id, sb.ID_BOX box, TRIM(b.NUMERO) nome, IF(b.ID_BOX IS NULL, 'S', 'N') excluido, IF(b.ATIVO = 'True', 'S', 'N') ativo,
		b.AREA_INTERNA area_interna, b.COEF_CONDOMINIO coef_condominio, b.COEF_PUBLICIDADE coef_publicidade,
		(SELECT s.LIG_CODIGO_SOCIO FROM box_socios s WHERE s.LIG_ID_BOX = sb.ID_BOX AND s.PRINCIPAL = 'True' ORDER BY s.ID_CONTROLE LIMIT 1) proprietario,
		(SELECT TRIM(f.RAZAO_SOCIAL) FROM box_socios s JOIN ${publico()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO
			WHERE s.LIG_ID_BOX = sb.ID_BOX AND s.PRINCIPAL = 'True' ORDER BY s.ID_CONTROLE LIMIT 1) proprietario_nome
		FROM shp_locacoes_box sb LEFT JOIN boxes b ON b.ID_BOX = sb.ID_BOX WHERE sb.ID_LOCACAO = :codigo ORDER BY b.NUMERO, sb.ID_BOX`, { codigo }, transaction);
	return linhas.map((b) => ({
		id: Number(b.id) || 0,
		box: Number(b.box) || 0,
		nome: b.nome || (b.excluido === 'S' ? `box excluído (${b.box})` : `Box ${b.box}`),
		excluido: b.excluido === 'S' ? 'S' : 'N',
		ativo: b.ativo === 'S' ? 'S' : 'N',
		area_interna: Number(b.area_interna) || 0,
		coef_condominio: Number(b.coef_condominio) || 0,
		coef_publicidade: Number(b.coef_publicidade) || 0,
		proprietario: Number(b.proprietario) || 0,
		proprietario_nome: b.proprietario_nome || '',
	}));
}

/** Onde a locação já aparece no faturamento (ordens distintas): impede trocar a empresa e excluir. */
async function ordensDa(codigo, transaction) {
	const linhas = await consultar(`SELECT ID_ORDEM ordem FROM shp_fatur_ordem WHERE ID_LOCACAO = :codigo UNION SELECT ID_ORDEM FROM shp_previa_fatur WHERE ID_LOCACAO = :codigo
		UNION SELECT ID_ORDEM FROM shp_previa_finalizado WHERE ID_LOCACAO = :codigo ORDER BY ordem DESC`, { codigo }, transaction);
	return linhas.map((l) => Number(l.ordem) || 0);
}

/** Locação no formato da tela, com os boxes, ou null (inexistente ou de empresa não liberada). */
async function ler(codigo, filtroFilial = '', transaction) {
	const [l] = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE L.ID_LOCACAO = :codigo ${filtroFilial}`, { codigo }, transaction);
	if (!l) return null;
	const [boxes, ordens] = [await boxesDa(codigo, transaction), await ordensDa(codigo, transaction)];
	return { ...normalizar(l), boxes, ordens: ordens.length };
}

async function lerOuFalhar(codigo, filtroFilial = '', transaction) {
	const r = await ler(codigo, filtroFilial, transaction);
	if (!r) throw new ErroLocacao('nao_encontrado', `Locação ${codigo} não encontrada.`);
	return r;
}

/** Avisos de cadastro que não impedem gravar. */
function avisosDa(r) {
	const avisos = [];
	if (r.vencida === 'S') avisos.push(`O término (${br(r.termino)}) já passou. A cobrança continua enquanto a locação estiver ativa.`);
	if (r.ativo === 'S' && r.locatario_ativo === 'N') avisos.push('O locatário está inativo no cadastro de clientes.');
	const semDono = r.boxes.filter((b) => !b.proprietario).map((b) => b.nome);
	if (semDono.length) avisos.push(`Sem proprietário principal: ${lista(semDono)}.`);
	return avisos;
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'L.ID_LOCACAO', locatario: 'locatario_nome', locatario_documento: 'locatario_documento', boxes: 'boxes_nomes', filial: 'L.ID_FILIAL',
	inicio: 'L.DATA_INICIO', termino: 'termino', agrupar_boleto: 'L.AGRUPAR_BOLETO', ativo: 'L.ATIVO',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, L.ID_LOCACAO DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, L.ID_LOCACAO DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'L.ID_LOCACAO DESC';
}

/** Condições dos filtros da tela (listagem e relatório). */
function montarWhere(q, { permitido, filtroFilial }) {
	const where = [`L.ID_LOCACAO <> 0 ${filtroFilial}`];
	const repl = {};
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `L.ID_LOCACAO IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.ativo === 'S' || q.ativo === 'N') { where.push('L.ATIVO = :ativo'); repl.ativo = q.ativo; }
	if (q.vencida === 'S') where.push(`${SQL.vencida()} = 'S'`);
	for (const [param, coluna] of [['filial', 'L.ID_FILIAL'], ['locatario', 'L.ID_LOCATARIO']]) {
		const valor = param === 'locatario' ? codigoReal(q[param]) : parseInt(q[param], 10);
		if (valor > 0) { where.push(`${coluna} = :${param}`); repl[param] = valor; }
	}
	if (codigoReal(q.box) > 0) {
		where.push('EXISTS (SELECT 1 FROM shp_locacoes_box xb WHERE xb.ID_LOCACAO = L.ID_LOCACAO AND xb.ID_BOX = :box)');
		repl.box = codigoReal(q.box);
	}
	if (dataIso(q.cadastro_inicio)) { where.push('L.DATA_CADASTRO >= :cadastroInicio'); repl.cadastroInicio = dataIso(q.cadastro_inicio); }
	if (dataIso(q.cadastro_fim)) { where.push('L.DATA_CADASTRO <= :cadastroFim'); repl.cadastroFim = dataIso(q.cadastro_fim); }

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		const busca = ['C.NOME LIKE :texto', 'C.APELIDO LIKE :texto', 'C.CPF LIKE :texto', 'L.OBSERVACAO LIKE :texto',
			'EXISTS (SELECT 1 FROM shp_locacoes_box xb JOIN boxes bx ON bx.ID_BOX = xb.ID_BOX WHERE xb.ID_LOCACAO = L.ID_LOCACAO AND bx.NUMERO LIKE :texto)'];
		if (/^\d+$/.test(texto)) {
			busca.push('L.ID_LOCACAO = :numeroBusca', 'L.ID_LOCATARIO = :numeroBusca');
			repl.numeroBusca = Number(texto);
		}
		const digitos = texto.replace(/[.\-/\s]/g, '');
		if (/^\d{4,}$/.test(digitos)) {
			busca.push("REPLACE(REPLACE(REPLACE(COALESCE(C.CPF, ''), '.', ''), '/', ''), '-', '') LIKE :documento");
			repl.documento = `%${digitos}%`;
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroLocacao('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { condicao: where.join(' AND '), repl };
}

/** Listagem: busca, filtros da barra (situação, vencida, empresa, locatário, box), filtro avançado, colunas, ordem e página. */
async function listar(q, { permitido, filtroFilial = '' }) {
	const { condicao, repl } = montarWhere(q, { permitido, filtroFilial });
	const [t] = await consultar(`SELECT COUNT(*) total FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const total = Number(t && t.total) || 0;
	if (q.somente_total === '1') return { total };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { total, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- validação

function lerBoxes(valor) {
	const itens = Array.isArray(valor) ? valor : [];
	return [...new Set(itens.map((b) => codigoReal(b && typeof b === 'object' ? b.box : b)).filter((b) => b > 0))];
}

/** Boxes que já estão em outra locação ativa da mesma empresa. */
async function conflitos(boxes, filial, ignorar, transaction) {
	if (!boxes.length) return [];
	return consultar(`SELECT DISTINCT sb.ID_BOX box, TRIM(b.NUMERO) nome, L.ID_LOCACAO locacao, TRIM(C.NOME) locatario_nome
		FROM shp_locacoes_box sb JOIN shp_locacoes L ON L.ID_LOCACAO = sb.ID_LOCACAO LEFT JOIN boxes b ON b.ID_BOX = sb.ID_BOX
		LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.ID_LOCATARIO
		WHERE sb.ID_BOX IN (:boxes) AND L.ID_FILIAL = :filial AND L.ATIVO = 'S' AND L.ID_LOCACAO <> :ignorar ORDER BY b.NUMERO`, { boxes, filial, ignorar }, transaction);
}
const textoConflito = (c) => `O box ${c.nome || c.box} já está na locação ${c.locacao} (${c.locatario_nome || 'locatário não encontrado'}), ativa nesta empresa.`;

/** Dados dos boxes pedidos (nome, situação e proprietário principal). Em transação, segura os registros. */
async function dadosDosBoxes(boxes, transaction) {
	if (!boxes.length) return new Map();
	const linhas = await consultar(`SELECT b.ID_BOX box, TRIM(b.NUMERO) nome, IF(b.ATIVO = 'True', 'S', 'N') ativo FROM boxes b WHERE b.ID_BOX IN (:boxes) ORDER BY b.ID_BOX${transaction ? ' FOR UPDATE' : ''}`, { boxes }, transaction);
	const socios = await consultar(`SELECT LIG_ID_BOX box, LIG_CODIGO_SOCIO socio FROM box_socios WHERE LIG_ID_BOX IN (:boxes) AND PRINCIPAL = 'True' ORDER BY ID_CONTROLE DESC`, { boxes }, transaction);
	const dono = new Map(socios.map((s) => [Number(s.box), Number(s.socio) || 0]));
	return new Map(linhas.map((b) => [Number(b.box), { nome: b.nome || `Box ${b.box}`, ativo: b.ativo, proprietario: dono.get(Number(b.box)) || 0 }]));
}

/** Lê e confere o que veio da tela. antes: a locação em alteração (o que já estava gravado continua aceito). */
async function validar(corpo, { antes = null, liberadas = null, transaction }) {
	const c = corpo || {};
	const problemas = [];
	const dados = {
		filial: parseInt(c.filial, 10) || 0,
		locatario: codigoReal(c.locatario),
		inicio: dataIso(c.inicio),
		termino: dataIso(c.termino),
		agrupar_boleto: c.agrupar_boleto === undefined || c.agrupar_boleto === null || c.agrupar_boleto === '' ? 'S' : sn(c.agrupar_boleto),
		observacao: String(c.observacao ?? '').trim(),
		boxes: lerBoxes(c.boxes),
	};

	const mesmaEmpresa = antes && antes.filial === dados.filial;
	if (dados.filial <= 0) problemas.push('Informe a empresa.');
	else if (liberadas && !liberadas.includes(dados.filial)) problemas.push(`A empresa ${dados.filial} não está liberada para você.`);
	else if (!mesmaEmpresa) {
		const [e] = await consultar("SELECT FILIAL filial, COALESCE(ATIVO, 'S') ativo FROM empresas WHERE FILIAL = :f", { f: dados.filial }, transaction);
		if (!e) problemas.push(`Empresa ${dados.filial} não encontrada.`);
		else if (e.ativo === 'N') problemas.push(`A empresa ${dados.filial} está inativa.`);
		if (antes && antes.ordens) problemas.push('A empresa não pode ser trocada: a locação já está em ordem de faturamento. Inative esta locação e cadastre outra na empresa certa.');
	}

	if (dados.locatario <= 0) problemas.push('Informe o locatário.');
	else if (!(antes && antes.locatario === dados.locatario)) {
		const [cli] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, COALESCE(ATIVO, 'S') ativo FROM ${publico()}.cad_clie WHERE CODIGO = :c`, { c: dados.locatario }, transaction);
		if (!cli) problemas.push(`Locatário ${dados.locatario} não encontrado no cadastro de clientes.`);
		else if (cli.ativo === 'N') problemas.push(`O cliente ${cli.nome || dados.locatario} está inativo e não pode ser o locatário.`);
	}

	// Locações antigas do desktop sem início gravado podem continuar assim
	if (!dados.inicio && (String(c.inicio || '').trim() || !(antes && !antes.inicio))) problemas.push('Informe o início da locação.');
	if (String(c.termino || '').trim() && !dados.termino) problemas.push('O término não é uma data válida.');
	if (dados.termino && dados.inicio && dados.termino <= dados.inicio) problemas.push('O término deve ser depois do início (ou fique em branco).');
	if (dados.observacao.length > MAX_OBSERVACAO) problemas.push(`A observação tem no máximo ${MAX_OBSERVACAO} caracteres.`);

	const jaEstavam = new Set(antes ? antes.boxes.map((b) => b.box) : []);
	const info = await dadosDosBoxes(dados.boxes, transaction);
	if (!dados.boxes.length) problemas.push('Informe ao menos um box.');
	else if (dados.boxes.length > MAX_BOXES) problemas.push(`Uma locação tem no máximo ${MAX_BOXES} boxes.`);
	for (const box of dados.boxes) {
		if (jaEstavam.has(box)) continue;
		if (!info.has(box)) problemas.push(`Box ${box} não encontrado.`);
		else if (info.get(box).ativo !== 'S') problemas.push(`O box ${info.get(box).nome} está inativo.`);
	}
	if (dados.filial > 0 && (!antes || antes.ativo === 'S')) {
		(await conflitos(dados.boxes, dados.filial, antes ? antes.numero : 0, transaction)).forEach((x) => problemas.push(textoConflito(x)));
	}
	if (problemas.length) throw invalido(problemas);
	return { dados, info };
}

// ---------------------------------------------------------------- gravação

async function gravarHistorico(boxes, historico, usuario, transaction) {
	for (const box of boxes) {
		await executar(`INSERT INTO box_historico (ID_BOX, TIPO_IMOVEL, TIPO_MVTO, HISTORICO, DATA_MVTO, HORA_MVTO, ID_USUARIO)
			VALUES (:box, 'B', 'L', :historico, :hoje, :hora, :usuario)`, { box, historico: String(historico).slice(0, 2000), hoje: hoje(), hora: agoraHora(), usuario: Number(usuario) || 0 }, transaction);
	}
}

const inserirBox = (locacao, box, proprietario, transaction) => executar('INSERT INTO shp_locacoes_box (ID_LOCACAO, ID_BOX, ID_SOCIO_PRINC) VALUES (:locacao, :box, :proprietario)',
	{ locacao, box, proprietario }, transaction);

/** Nova locação, sempre ativa. Devolve { registro, avisos }. */
async function incluir(corpo, { liberadas = null, usuario = 0 } = {}) {
	const codigo = await principal.transaction(async (transaction) => {
		const { dados: d, info } = await validar(corpo, { liberadas, transaction });
		const [id] = await principal.query(`INSERT INTO shp_locacoes (ID_FILIAL, ID_LOCATARIO, STATUS_LOCACAO, ATIVO, DATA_CADASTRO, DATA_ALTERACAO, OBSERVACAO, DATA_INICIO, DATA_TERMINO, AGRUPAR_BOLETO)
			VALUES (:filial, :locatario, 0, 'S', :hoje, NULL, :observacao, :inicio, :termino, :agrupar)`, {
			replacements: { filial: d.filial, locatario: d.locatario, hoje: hoje(), observacao: d.observacao, inicio: d.inicio, termino: d.termino || SEM_DATA, agrupar: d.agrupar_boleto },
			type: QueryTypes.INSERT, transaction,
		});
		const numero = Number(id) || 0;
		for (const box of d.boxes) await inserirBox(numero, box, info.get(box).proprietario, transaction);
		await boxLocado.marcarLocados(d.boxes, transaction);
		await gravarHistorico(d.boxes, `Nova Locação: ${numero}`, usuario, transaction);
		return numero;
	});
	const registro = await lerOuFalhar(codigo);
	return { registro, avisos: avisosDa(registro) };
}

/** Altera a locação (a situação só muda por mudarSituacao). Devolve { antes, depois, avisos }. */
async function alterar(id, corpo, { filtroFilial = '', liberadas = null, usuario = 0 } = {}) {
	const codigo = codigoReal(id);
	const antes = await principal.transaction(async (transaction) => {
		await consultar('SELECT ID_LOCACAO codigo FROM shp_locacoes WHERE ID_LOCACAO = :codigo FOR UPDATE', { codigo }, transaction);
		const atual = await lerOuFalhar(codigo, filtroFilial, transaction);
		const { dados: d, info } = await validar(corpo, { antes: atual, liberadas, transaction });
		await executar(`UPDATE shp_locacoes SET ID_FILIAL = :filial, ID_LOCATARIO = :locatario, OBSERVACAO = :observacao, DATA_INICIO = :inicio, DATA_TERMINO = :termino,
			AGRUPAR_BOLETO = :agrupar, DATA_ALTERACAO = :hoje WHERE ID_LOCACAO = :codigo`, {
			filial: d.filial, locatario: d.locatario, observacao: d.observacao, inicio: d.inicio || SEM_DATA, termino: d.termino || SEM_DATA, agrupar: d.agrupar_boleto, hoje: hoje(), codigo,
		}, transaction);

		const ficam = new Set(d.boxes);
		const eram = new Set(atual.boxes.map((b) => b.box));
		const removidos = atual.boxes.filter((b) => !ficam.has(b.box));
		const novos = d.boxes.filter((b) => !eram.has(b));
		if (removidos.length) await executar('DELETE FROM shp_locacoes_box WHERE ID_LOCACAO = :codigo AND ID_BOX IN (:boxes)', { codigo, boxes: removidos.map((b) => b.box) }, transaction);
		for (const box of novos) await inserirBox(codigo, box, info.get(box).proprietario, transaction);
		if (atual.ativo === 'S') {
			await boxLocado.marcarLocados(novos, transaction);
			await boxLocado.liberar(removidos.map((b) => b.box), transaction);
		}

		const mudou = (texto) => gravarHistorico(d.boxes, texto, usuario, transaction);
		if (atual.locatario !== d.locatario) await mudou(`Locação cód: ${codigo}, mudou locatário de: ${atual.locatario} para: ${d.locatario}`);
		if (atual.filial !== d.filial) await mudou(`Locação cód: ${codigo}, mudou empresa de: ${atual.filial} para: ${d.filial}`);
		if (atual.agrupar_boleto !== d.agrupar_boleto) await mudou(`Locação cód: ${codigo} mudou Agrupamento Boleto para: ${d.agrupar_boleto === 'S' ? 'Sim' : 'Não'}`);
		for (const b of removidos) await gravarHistorico([b.box], `Removido Box: ${b.box}/${b.nome} da locação: ${codigo}`, usuario, transaction);
		for (const b of novos) await gravarHistorico([b], `Adicionado Box: ${b}/${info.get(b).nome} da locação: ${codigo}`, usuario, transaction);
		return atual;
	});
	const depois = await lerOuFalhar(codigo);
	return { antes, depois, avisos: avisosDa(depois) };
}

/** Títulos em aberto do locatário na empresa da locação, ligados aos boxes dela (cada título uma vez). */
async function titulosEmAberto(r, transaction) {
	const boxes = r.boxes.map((b) => b.box);
	if (!boxes.length) return [];
	const linhas = await consultar(`SELECT DISTINCT T.CODIGO codigo, TRIM(T.DOCUMENTO) documento, T.VALOR valor, ${dataSql('T.VENCIMENTO')} vencimento
		FROM shp_box_ct_receb V JOIN ${financeiro()}.ct_receb T ON T.CODIGO = V.ID_CT_RECEB
		WHERE V.ID_CODIGO_IMOVEL IN (:boxes) AND V.TIPO_IMOVEL = 'B' AND T.CLIENTE = :locatario AND T.FILIAL = :filial AND COALESCE(T.VALOR_PAGO, 0) = 0
			AND COALESCE(T.AGRUP_DESTINO, 0) = 0 AND NOT (T.INADIMPLENCIA IS NOT NULL AND T.INADIMPLENCIA > '1900-01-01')
		ORDER BY vencimento, T.CODIGO`, { boxes, locatario: r.locatario, filial: r.filial }, transaction);
	return linhas.map((t) => ({ codigo: Number(t.codigo), documento: t.documento || '', valor: Number(t.valor) || 0, vencimento: t.vencimento }));
}

/**
 * Ativa ou inativa. Ativar confere de novo os boxes (existentes, ativos e sem outra locação na empresa). Inativar com
 * título em aberto pede confirmação; verTitulos (permissão 102.01) diz se os títulos podem ser mostrados.
 */
async function mudarSituacao(id, ativo, { filtroFilial = '', usuario = 0, confirmar = false, verTitulos = false } = {}) {
	const codigo = codigoReal(id);
	const novo = sn(ativo);
	const antes = await principal.transaction(async (transaction) => {
		await consultar('SELECT ID_LOCACAO codigo FROM shp_locacoes WHERE ID_LOCACAO = :codigo FOR UPDATE', { codigo }, transaction);
		const r = await lerOuFalhar(codigo, filtroFilial, transaction);
		if (r.ativo === novo) return r;
		const boxes = r.boxes.map((b) => b.box);
		if (novo === 'S') {
			const problemas = [];
			if (!boxes.length) problemas.push('A locação não tem box: inclua ao menos um antes de ativar.');
			const info = await dadosDosBoxes(boxes, transaction);
			r.boxes.forEach((b) => {
				if (!info.has(b.box)) problemas.push(`O box ${b.box} foi excluído do cadastro: retire-o da locação antes de ativar.`);
				else if (info.get(b.box).ativo !== 'S') problemas.push(`O box ${b.nome} está inativo.`);
			});
			(await conflitos(boxes, r.filial, codigo, transaction)).forEach((x) => problemas.push(textoConflito(x)));
			if (problemas.length) throw invalido(problemas);
		} else if (!confirmar) {
			const titulos = await titulosEmAberto(r, transaction);
			if (titulos.length) {
				throw new ErroLocacao('confirmar', `O locatário tem ${titulos.length} título(s) em aberto desta locação. Eles continuam no contas a receber.`,
					{ confirmar: true, quantidade: titulos.length, titulos: verTitulos ? titulos.slice(0, 20) : [] });
			}
		}
		await executar('UPDATE shp_locacoes SET ATIVO = :novo, DATA_ALTERACAO = :hoje WHERE ID_LOCACAO = :codigo', { novo, hoje: hoje(), codigo }, transaction);
		if (novo === 'S') await boxLocado.marcarLocados(boxes, transaction);
		else await boxLocado.liberar(boxes, transaction);
		await gravarHistorico(boxes, `${novo === 'S' ? 'ATIVAÇÃO' : 'INATIVAÇÃO'} da Locação: ${codigo}`, usuario, transaction);
		return r;
	});
	const depois = await lerOuFalhar(codigo);
	return { antes, depois, avisos: novo === 'S' ? avisosDa(depois) : [] };
}

/**
 * O que impede excluir a locação: ordem ou prévia, extra dos boxes lançado na empresa durante a locação e título do
 * locatário. O extra e o título são ligados ao box, não à locação.
 */
async function usosDa(r, transaction) {
	const usos = [];
	const ordens = await ordensDa(r.numero, transaction);
	if (ordens.length) usos.push(`está em ${ordens.length} ordem(ns) de faturamento (${ordens.slice(0, 5).join(', ')}${ordens.length > 5 ? '...' : ''})`);
	const boxes = r.boxes.map((b) => b.box);
	if (!boxes.length) return usos;
	const fim = r.ativo === 'N' && r.data_alteracao ? r.data_alteracao : '9999-12-31';
	const [e] = await consultar(`SELECT COUNT(*) qtd FROM shp_extras WHERE LIG_ID_IMOVEL IN (:boxes) AND TIPO_IMOVEL = 'B' AND COALESCE(ID_FILIAL, :filial) IN (0, :filial)
		AND DATA_CADASTRO BETWEEN :inicio AND :fim`, { boxes, filial: r.filial, inicio: r.data_cadastro || '1900-01-01', fim }, transaction);
	if (Number(e && e.qtd)) usos.push(`tem ${e.qtd} extra(s) lançado(s) nos boxes`);
	const [t] = await consultar(`SELECT COUNT(DISTINCT T.CODIGO) qtd FROM shp_box_ct_receb V JOIN ${financeiro()}.ct_receb T ON T.CODIGO = V.ID_CT_RECEB
		WHERE V.ID_CODIGO_IMOVEL IN (:boxes) AND V.TIPO_IMOVEL = 'B' AND T.CLIENTE = :locatario AND T.FILIAL = :filial`, { boxes, locatario: r.locatario, filial: r.filial }, transaction);
	if (Number(t && t.qtd)) usos.push(`tem ${t.qtd} título(s) do locatário no contas a receber`);
	return usos;
}

const descrever = (r) => `Locação ${r.numero} - ${r.locatario_nome || `cliente ${r.locatario}`}${r.boxes_nomes ? ` (${r.boxes_nomes})` : ''}`;

/** Exclui as locações informadas, tudo ou nada (409 com as que estão em uso). Devolve as excluídas. */
async function excluir(ids, { filtroFilial = '', usuario = 0 } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroLocacao('invalido', 'Informe as locações a excluir.');
	return principal.transaction(async (transaction) => {
		await consultar('SELECT ID_LOCACAO codigo FROM shp_locacoes WHERE ID_LOCACAO IN (:codigos) FOR UPDATE', { codigos }, transaction);
		const registros = [];
		for (const c of codigos) registros.push(await ler(c, filtroFilial, transaction));
		const faltando = codigos.filter((c, i) => !registros[i]);
		if (faltando.length) throw new ErroLocacao('nao_encontrado', `Locação(ões) não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);
		const bloqueados = [];
		for (const r of registros) {
			const usos = await usosDa(r, transaction);
			if (usos.length) bloqueados.push({ codigo: r.codigo, nome: descrever(r), usos });
		}
		if (bloqueados.length) {
			throw new ErroLocacao('em_uso', `Nenhuma locação foi excluída. Não podem ser excluídas: ${bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ')}. Desmarque essas locações e exclua as demais, ou inative-as.`, { bloqueados });
		}
		await executar('DELETE FROM shp_locacoes_box WHERE ID_LOCACAO IN (:codigos)', { codigos }, transaction);
		await executar('DELETE FROM shp_locacoes WHERE ID_LOCACAO IN (:codigos)', { codigos }, transaction);
		for (const r of registros) {
			const boxes = r.boxes.map((b) => b.box);
			if (r.ativo === 'S') await boxLocado.liberar(boxes, transaction);
			await gravarHistorico(boxes, `Exclusão da Locação: ${r.numero}`, usuario, transaction);
		}
		return registros;
	});
}

// ---------------------------------------------------------------- prévia e relatório

/** Resumo para a prévia: a locação, os boxes, o contato do locatário e, com 102.01, os títulos em aberto. */
async function resumo(id, { filtroFilial = '', verTitulos = false } = {}) {
	const r = await lerOuFalhar(codigoReal(id), filtroFilial);
	const [contato] = await consultar(`SELECT TRIM(TELEFONE_COM) telefone, TRIM(CELULAR) celular, TRIM(EMAIL) email, TRIM(CIDADE) cidade, TRIM(ESTADO) estado
		FROM ${publico()}.cad_clie WHERE CODIGO = :c`, { c: r.locatario });
	const titulos = verTitulos ? await titulosEmAberto(r) : null;
	return {
		...r,
		contato: contato || null,
		titulos: titulos && { quantidade: titulos.length, valor: Math.round(titulos.reduce((t, x) => t + x.valor, 0) * 100) / 100,
			vencidos: titulos.filter((t) => t.vencimento && t.vencimento < hoje()).length },
		avisos: avisosDa(r),
	};
}

const MODELOS = {
	box: 'box_nome, locatario_nome, codigo',
	locatario: 'locatario_nome, codigo, box_nome',
	proprietario: 'proprietario_nome, box_nome, codigo',
};

/** Relatório de locações (706.05): uma linha por box, com os filtros da tela e o período de cadastro, na ordem do modelo. */
async function relatorio(q, { permitido, filtroFilial = '' }) {
	const modelo = MODELOS[q.modelo] ? q.modelo : 'box';
	const { condicao, repl } = montarWhere(q, { permitido, filtroFilial });
	const linhas = await consultar(`SELECT L.ID_LOCACAO codigo, L.ID_FILIAL filial, ${SQL.empresa()} empresa_nome, L.ID_LOCATARIO locatario, TRIM(C.NOME) locatario_nome,
		TRIM(C.APELIDO) locatario_fantasia, TRIM(C.CPF) locatario_documento, L.ATIVO ativo, L.AGRUPAR_BOLETO agrupar_boleto, ${dataSql('L.DATA_INICIO')} inicio,
		DATE_FORMAT(${SQL.termino()}, '%Y-%m-%d') termino, ${dataSql('L.DATA_CADASTRO')} data_cadastro, X.ID_BOX box,
		IF(X.ID_BOX IS NULL, '', COALESCE(TRIM(B.NUMERO), CONCAT('box excluído (', X.ID_BOX, ')'))) box_nome,
		COALESCE((SELECT s.LIG_CODIGO_SOCIO FROM box_socios s WHERE s.LIG_ID_BOX = X.ID_BOX AND s.PRINCIPAL = 'True' ORDER BY s.ID_CONTROLE LIMIT 1), 0) proprietario,
		COALESCE((SELECT TRIM(f.RAZAO_SOCIAL) FROM box_socios s JOIN ${publico()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO
			WHERE s.LIG_ID_BOX = X.ID_BOX AND s.PRINCIPAL = 'True' ORDER BY s.ID_CONTROLE LIMIT 1), '') proprietario_nome
		FROM ${filtros.FROM()} LEFT JOIN shp_locacoes_box X ON X.ID_LOCACAO = L.ID_LOCACAO LEFT JOIN boxes B ON B.ID_BOX = X.ID_BOX
		WHERE ${condicao} ORDER BY ${MODELOS[modelo]}`, repl);
	return {
		modelo,
		locacoes: new Set(linhas.map((l) => Number(l.codigo))).size,
		data: linhas.map((l) => ({ ...l, codigo: Number(l.codigo), filial: Number(l.filial), locatario: Number(l.locatario), box: Number(l.box) || 0, proprietario: Number(l.proprietario) || 0,
			empresa_nome: String(l.empresa_nome || '').trim(), locatario_nome: l.locatario_nome || '', locatario_fantasia: l.locatario_fantasia || '', locatario_documento: l.locatario_documento || '' })),
	};
}

module.exports = {
	ErroLocacao, listar, ler, lerOuFalhar, incluir, alterar, mudarSituacao, excluir, resumo, relatorio, titulosEmAberto, descrever, codigoReal, br,
};
