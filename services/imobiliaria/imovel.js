const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const modulos = require('../../utils/modulos_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/imovel_filtros');
const { boxCerto, ADICIONADO } = require('../../controllers/imobiliaria/box_historico_filtros');
const { terminoValido } = require('../../controllers/imobiliaria/shp_locacao_filtros');

/*
 * Imobiliária > Cadastros > Imóveis (SAX desktop: IMOBILIARIA/forms_cadastro/u_cadastroboxes.pas,
 * forms_consulta/u_consultaboxes.pas e data_module/u_dm_boxes.pas): regras do cadastro, sem HTTP.
 *   - identificação, empresa (existente e liberada ao usuário) e tipo de administração (existente) obrigatórios;
 *     identificação repetida na mesma empresa só gera aviso (a base já tem repetidos);
 *   - proprietários (fornecedores existentes, sem repetir): quotas maiores que zero somando 100%, taxa de administração
 *     do 13º maior que zero e um único principal (com um só proprietário, ele é o principal);
 *   - não inativa imóvel com contrato de locação ativo e não retira proprietário com contrato de administração ativo;
 *   - data de alteração do valor só quando o valor sugerido muda (e o valor anterior vai para box_valorlocacao);
 *   - anexos JPG, JPEG, BMP ou PDF de até 1,5 MB, gravados em anexos_box como no desktop;
 *   - módulo Shopping: coeficientes, código externo, histórico do box (box_historico) e cópia de áreas e
 *     coeficientes para a base externa (parâmetros *_EXTERNO_SHOPPING), como o desktop;
 *   - imóvel com movimento (contratos, locações, parcelas, reajustes...) não é excluído (o desktop excluía).
 * Registros de empresas não liberadas ao usuário não aparecem e respondem "não encontrado".
 */

class ErroImovel extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const TIPOS = filtros.TIPOS;
const SQL = filtros.SQL;
const TIPOS_ANEXO = { '.JPG': 'image/jpeg', '.JPEG': 'image/jpeg', '.BMP': 'image/bmp', '.PDF': 'application/pdf' };
const TAMANHO_MAX_ANEXO = 1.5 * 1024 * 1024;
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agoraHora = () => new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false });
const dataSql = filtros.dataSql;
const ausente = (erro) => TABELA_AUSENTE.includes(erro && (erro.original || erro).code);
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};
const arred = (v, casas) => Math.round(v * 10 ** casas) / 10 ** casas;
const sn = (v) => (v === true || ['S', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase()) ? 'S' : 'N');

/** Tabelas que usam o imóvel (TIPO_IMOVEL = 'B' onde a coluna existe). Tabelas ausentes na base são ignoradas. */
const USOS = [
	{ tabela: 'contrato_adm', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'contrato(s) de administração' },
	{ tabela: 'locacao_imoveis', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'contrato(s) de locação' },
	{ tabela: 'mvto_locacoes', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'movimento(s) de locação' },
	{ tabela: 'locacao_parcelas', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'parcela(s) de locação' },
	{ tabela: 'mvto_contrato_adm', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'movimento(s) de contrato de administração' },
	{ tabela: 'mvto_reajustes', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'reajuste(s) de aluguel' },
	{ tabela: 'locacao_extras', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'extra(s) de locação' },
	{ tabela: 'contrato_adm_extras', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'extra(s) de contrato de administração' },
	{ tabela: 'condominio_extras', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'extra(s) de condomínio' },
	{ tabela: 'locacao_decimo', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'lançamento(s) de 13º' },
	{ tabela: 'locacao_faturloja', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'faturamento(s) de loja' },
	{ tabela: 'ordens_locacoes_contratoadm', coluna: 'ID_IMOVEL', tipo: false, nome: 'ordem(ns) de faturamento' },
	{ tabela: 'repasse_personalizado', coluna: 'ID_IMOVEL', tipo: false, nome: 'repasse(s) personalizado(s)' },
	{ tabela: 'mvto_irpf_dimob', coluna: 'LIG_ID_IMOVEL', tipo: false, nome: 'lançamento(s) da DIMOB' },
	{ tabela: 'shp_locacoes_box', coluna: 'ID_BOX', tipo: false, nome: 'locação(ões) do shopping' },
	{ tabela: 'shp_chamadacap_box', coluna: 'ID_BOX', tipo: false, nome: 'chamada(s) de capital' },
	{ tabela: 'shp_extras', coluna: 'LIG_ID_IMOVEL', tipo: true, nome: 'extra(s) do shopping' },
];

// ---------------------------------------------------------------- leitura

const nomeEmpresa = "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL))";

/** Registro completo no formato da tela (sem o conteúdo dos anexos). */
async function ler(codigo, liberadas = null) {
	const [b] = await consultar(`SELECT b.ID_BOX codigo, b.NUMERO identificacao, b.LIG_ID_FILIAL filial, ${nomeEmpresa} empresa_nome,
		b.LIG_ID_TIPOADMIN tipo_admin_codigo, t.TIPOADM tipo_admin, IF(b.ATIVO = 'True', 'S', 'N') ativo,
		b.AREA_INTERNA area_interna, b.AREA_FRONTAL area_frontal, b.VALOR_LOCACAO_SUGERIDO valor_locacao_sugerido,
		${dataSql('b.DATA_ALTERACAO_VALOR')} data_alteracao_valor, b.VALOR_ULTIMO_REAJUSTE valor_ultimo_reajuste,
		${dataSql('b.DATA_ULTIMO_REAJUSTE')} data_ultimo_reajuste, b.OBSERVACAO observacao,
		b.COEF_CONDOMINIO coef_condominio, b.COEF_PUBLICIDADE coef_publicidade, b.COEF_CHAMADACAPITAL coef_chamada_capital,
		b.CODIGO_EXTERNO codigo_externo, b.STATUS_LOCACAO status_locacao,
		${dataSql('b.DATA_CADASTRO')} data_cadastro, ${dataSql('b.DATA_ALTERACAO')} data_alteracao
		FROM boxes b LEFT JOIN empresas e ON e.FILIAL = b.LIG_ID_FILIAL LEFT JOIN box_tipoadmin t ON t.ID_TIPO = b.LIG_ID_TIPOADMIN
		WHERE b.ID_BOX = :codigo`, { codigo });
	if (!b || (liberadas && !liberadas.includes(Number(b.filial)))) return null;

	const [proprietarios, anexos, todasLocacoes] = await Promise.all([
		consultar(`SELECT s.ID_CONTROLE controle, s.LIG_CODIGO_SOCIO fornecedor, TRIM(f.RAZAO_SOCIAL) nome, TRIM(f.NOME_FANTASIA) fantasia, f.CNPJ cnpj,
			s.QUOTA_SOCIO quota, s.TAXA_DECIMO_PERC taxa_decimo, IF(s.PRINCIPAL = 'True', 'S', 'N') principal, ${dataSql('s.DATA_CADASTRO')} data_cadastro
			FROM box_socios s LEFT JOIN ${filtros.publico()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO
			WHERE s.LIG_ID_BOX = :codigo ORDER BY s.PRINCIPAL = 'True' DESC, s.QUOTA_SOCIO DESC, s.ID_CONTROLE`, { codigo }),
		consultar(`SELECT ID_ANEXO id, DESCRICAO descricao, UPPER(TIPO_ARQUIVO) tipo, LENGTH(BLOB_ANEXO) tamanho, ${dataSql('DATA_CADASTRO')} data_cadastro
			FROM anexos_box WHERE LIG_ID_BOX = :codigo ORDER BY ID_ANEXO`, { codigo }).catch((e) => (ausente(e) ? [] : Promise.reject(e))),
		locacoesAtivas(codigo),
	]);
	const locacoes = todasLocacoes.filter((l) => !l.shopping || !liberadas || liberadas.includes(l.filial));

	return {
		...b,
		codigo: codificar(b.codigo),
		filial: Number(b.filial) || 0,
		empresa_nome: String(b.empresa_nome || '').trim(),
		identificacao: String(b.identificacao || '').trim(),
		tipo_admin: b.tipo_admin || '',
		tipo_admin_nome: TIPOS[b.tipo_admin] || '',
		tipo_admin_codigo: Number(b.tipo_admin_codigo) || 0,
		area_interna: Number(b.area_interna) || 0,
		area_frontal: Number(b.area_frontal) || 0,
		valor_locacao_sugerido: Number(b.valor_locacao_sugerido) || 0,
		valor_ultimo_reajuste: Number(b.valor_ultimo_reajuste) || 0,
		coef_condominio: Number(b.coef_condominio) || 0,
		coef_publicidade: Number(b.coef_publicidade) || 0,
		coef_chamada_capital: Number(b.coef_chamada_capital) || 0,
		codigo_externo: Number(b.codigo_externo) || 0,
		observacao: b.observacao || '',
		proprietarios: proprietarios.map((p) => ({
			...p,
			fornecedor: Number(p.fornecedor) || 0,
			nome: p.nome || '',
			fantasia: p.fantasia || '',
			cnpj: p.cnpj || '',
			quota: Number(p.quota) || 0,
			taxa_decimo: Number(p.taxa_decimo) || 0,
		})),
		anexos: anexos.map((a) => ({ ...a, tamanho: Number(a.tamanho) || 0, descricao: a.descricao || '', tipo: a.tipo || '' })),
		// locacao: a mais recente; locacoes: todas as ativas (no Shopping, uma por empresa) das empresas liberadas ao usuário
		locacao: locacoes[0] || null,
		locacoes,
		locacoes_outras_empresas: todasLocacoes.length - locacoes.length,
	};
}

async function lerOuFalhar(codigo, liberadas = null) {
	const r = await ler(codigo, liberadas);
	if (!r) throw new ErroImovel('nao_encontrado', `Imóvel ${codigo} não encontrado.`);
	return r;
}

/**
 * Contratos de locação ativos do imóvel, do mais recente ao mais antigo. Na Imobiliária só interessa o mais recente; no
 * Shopping o mesmo box é locado em mais de uma empresa (ex.: uma cobra o condomínio e a outra a publicidade).
 */
async function locacoesAtivas(codigo, transaction) {
	const [l] = await consultar(`SELECT l.ID_LOCACAO codigo, l.LIG_ID_LOCATARIO locatario, TRIM(c.NOME) locatario_nome, TRIM(c.APELIDO) locatario_fantasia,
		l.LIG_ID_FILIAL filial, ${nomeEmpresa} empresa_nome, li.VALOR_LOCACAO valor, ${dataSql('l.DATA_VIGENCIA_INICIAL')} inicio, ${dataSql('l.DATA_VIGENCIA_FINAL')} fim
		FROM locacao_imoveis li JOIN locacoes l ON l.ID_LOCACAO = li.LIG_ID_LOCACAO
		LEFT JOIN ${filtros.publico()}.cad_clie c ON c.CODIGO = l.LIG_ID_LOCATARIO LEFT JOIN empresas e ON e.FILIAL = l.LIG_ID_FILIAL
		WHERE li.TIPO_IMOVEL = 'B' AND li.LIG_ID_IMOVEL = :codigo AND l.ATIVO = 'True' ORDER BY l.ID_LOCACAO DESC LIMIT 1`, { codigo }, transaction)
		.catch((e) => (ausente(e) ? [] : Promise.reject(e)));
	const comum = (x) => ({ ...x, locatario: Number(x.locatario) || 0, filial: Number(x.filial) || 0, empresa_nome: String(x.empresa_nome || '').trim() });
	if (l) return [{ ...comum(l), valor: Number(l.valor) || 0 }];
	if (!(await modulos.ativo('shopping'))) return [];
	// Shopping: locação em shp_locacoes (ATIVO 'S'), como DadosLocacao do desktop
	const shp = await consultar(`SELECT DISTINCT sl.ID_LOCACAO codigo, sl.ID_LOCATARIO locatario, TRIM(c.NOME) locatario_nome, TRIM(c.APELIDO) locatario_fantasia,
		sl.ID_FILIAL filial, ${nomeEmpresa} empresa_nome, ${dataSql('sl.DATA_INICIO')} inicio, IF(${terminoValido('sl')}, ${dataSql('sl.DATA_TERMINO')}, NULL) fim
		FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO LEFT JOIN ${filtros.publico()}.cad_clie c ON c.CODIGO = sl.ID_LOCATARIO
		LEFT JOIN empresas e ON e.FILIAL = sl.ID_FILIAL
		WHERE sb.ID_BOX = :codigo AND sl.ATIVO = 'S' ORDER BY sl.ID_LOCACAO DESC`, { codigo }, transaction)
		.catch((e) => (ausente(e) ? [] : Promise.reject(e)));
	return shp.map((s) => ({ ...comum(s), valor: null, shopping: true }));
}

/** Por que o imóvel não pode ser inativado (locação ativa, mesmo de empresa não liberada ao usuário), ou ''. */
function bloqueioPorLocacao(r) {
	const nomes = r.locacoes.map((l) => `${l.codigo}${l.locatario_nome ? ` (${l.locatario_nome}${l.shopping && l.empresa_nome ? `, ${l.empresa_nome}` : ''})` : ''}`);
	if (nomes.length > 1) return `O imóvel tem os contratos de locação ${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]} ativos e não pode ser inativado.`;
	if (nomes.length) return `O imóvel tem o contrato de locação ${nomes[0]} ativo e não pode ser inativado.`;
	return r.locacoes_outras_empresas ? 'O imóvel tem contrato de locação ativo em uma empresa não liberada para você e não pode ser inativado.' : '';
}

/** Locações ativas do Shopping dos imóveis da página, por código do box (listagem e exportação). */
async function locacoesDosBoxes(codigos, liberadas) {
	const mapa = new Map();
	if (!codigos.length || !(await modulos.ativo('shopping')) || (liberadas && !liberadas.length)) return mapa;
	const linhas = await consultar(`SELECT DISTINCT sb.ID_BOX box, sl.ID_LOCACAO codigo, TRIM(c.NOME) locatario_nome, sl.ID_FILIAL filial, ${nomeEmpresa} empresa_nome
		FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO LEFT JOIN ${filtros.publico()}.cad_clie c ON c.CODIGO = sl.ID_LOCATARIO
		LEFT JOIN empresas e ON e.FILIAL = sl.ID_FILIAL
		WHERE sb.ID_BOX IN (:codigos) AND sl.ATIVO = 'S'${liberadas ? ` AND sl.ID_FILIAL IN (${liberadas.map(Number).join(',')})` : ''} ORDER BY sl.ID_LOCACAO DESC`, { codigos })
		.catch((e) => (ausente(e) ? [] : Promise.reject(e)));
	linhas.forEach(({ box, ...l }) => {
		const lista = mapa.get(Number(box)) || [];
		lista.push({ codigo: Number(l.codigo), locatario_nome: l.locatario_nome || '', filial: Number(l.filial) || 0, empresa_nome: String(l.empresa_nome || '').trim() });
		mapa.set(Number(box), lista);
	});
	return mapa;
}

/** Contratos de administração ativos do imóvel em que o proprietário recebe repasse. */
async function contratoAdmAtivoDoProprietario(imovel, fornecedor, transaction) {
	const linhas = await consultar(`SELECT C.ID_CONTRATO codigo FROM contrato_adm_repasse PP JOIN contrato_adm C ON C.ID_CONTRATO = PP.LIG_ID_CONTRATO
		WHERE PP.ID_CONTROLE <> 0 AND PP.LIG_ID_PROPRIETARIO = :fornecedor AND C.LIG_ID_IMOVEL = :imovel AND C.TIPO_IMOVEL = 'B' AND C.ATIVO = 'True' LIMIT 1`,
	{ fornecedor, imovel }, transaction).catch((e) => (ausente(e) ? [] : Promise.reject(e)));
	return linhas[0] ? linhas[0].codigo : null;
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'b.ID_BOX',
	identificacao: 'b.NUMERO',
	filial: 'b.LIG_ID_FILIAL',
	tipo_admin: 'tipo_admin',
	proprietario: 'proprietario_nome',
	locatario: 'locatario_nome',
	valor_locacao: 'b.VALOR_LOCACAO_SUGERIDO',
	ativo: 'b.ATIVO',
	qtd_proprietarios: 'qtd_proprietarios',
	area_interna: 'b.AREA_INTERNA',
	area_frontal: 'b.AREA_FRONTAL',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, b.NUMERO, b.ID_BOX`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, b.NUMERO, b.ID_BOX`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'b.NUMERO ASC, b.ID_BOX ASC';
}

/**
 * Listagem: busca (identificação, código, proprietário ou locatário, como o desktop), filtros da barra (empresa,
 * situação, locação, tipo), filtro avançado, colunas escolhidas, ordem e página. liberadas: empresas do usuário.
 */
async function listar(q, { permitido, liberadas = null }) {
	const where = ['1 = 1'];
	const repl = {};
	if (liberadas) where.push(liberadas.length ? `b.LIG_ID_FILIAL IN (${liberadas.map(Number).join(',')})` : '1 = 0');
	if (parseInt(q.filial, 10) > 0) { where.push('b.LIG_ID_FILIAL = :filial'); repl.filial = parseInt(q.filial, 10); }
	// Só os imóveis marcados na grid (relatórios dos selecionados)
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `b.ID_BOX IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.ativo === 'S') where.push("b.ATIVO = 'True'");
	if (q.ativo === 'N') where.push("b.ATIVO <> 'True'");
	if (q.locacao === 'S') where.push(`${SQL.locacaoAtiva()} = 'S'`);
	if (q.locacao === 'N') where.push(`${SQL.locacaoAtiva()} = 'N'`);
	if (TIPOS[q.tipo_admin]) { where.push(`${SQL.tipo()} = :tipo`); repl.tipo = q.tipo_admin; }
	if (q.tipo_admin === 'sem') where.push(`${SQL.tipo()} = ''`);
	if (parseInt(q.proprietario, 10) > 0) {
		where.push('EXISTS (SELECT 1 FROM box_socios so WHERE so.LIG_ID_BOX = b.ID_BOX AND so.LIG_CODIGO_SOCIO = :proprietario)');
		repl.proprietario = parseInt(q.proprietario, 10);
	}

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['b.NUMERO LIKE :texto',
			`EXISTS (SELECT 1 FROM box_socios so JOIN ${filtros.publico()}.cad_forn f ON f.CODIGO = so.LIG_CODIGO_SOCIO WHERE so.LIG_ID_BOX = b.ID_BOX AND (f.RAZAO_SOCIAL LIKE :texto OR f.NOME_FANTASIA LIKE :texto))`,
			`COALESCE(${SQL.locatarioNome(liberadas)}, '') LIKE :texto`];
		if (/^\d+$/.test(texto)) { busca.push('b.ID_BOX = :codigoBusca'); repl.codigoBusca = codigoReal(texto); }
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(liberadas), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroImovel('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM boxes b WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT b.ID_BOX codigo, b.NUMERO identificacao, b.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome,
		${SQL.tipo()} tipo_admin, IF(b.ATIVO = 'True', 'S', 'N') ativo, b.AREA_INTERNA area_interna, b.AREA_FRONTAL area_frontal,
		b.VALOR_LOCACAO_SUGERIDO valor_locacao_sugerido, ${SQL.proprietarioCodigo()} proprietario_codigo, ${SQL.proprietarioNome()} proprietario_nome,
		${SQL.qtdProprietarios()} qtd_proprietarios, ${SQL.locacaoCodigo(liberadas)} locacao_codigo, ${SQL.locatarioNome(liberadas)} locatario_nome
		${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM boxes b WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);

	const doShopping = await locacoesDosBoxes(linhas.map((l) => Number(l.codigo)), liberadas);
	const data = linhas.map((l) => ({
		...l,
		codigo: codificar(l.codigo),
		identificacao: String(l.identificacao || '').trim(),
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		tipo_admin_nome: TIPOS[l.tipo_admin] || '',
		area_interna: Number(l.area_interna) || 0,
		area_frontal: Number(l.area_frontal) || 0,
		valor_locacao_sugerido: Number(l.valor_locacao_sugerido) || 0,
		proprietario_nome: l.proprietario_nome || '',
		qtd_proprietarios: Number(l.qtd_proprietarios) || 0,
		locatario_nome: l.locatario_nome || '',
		locacao_codigo: l.locacao_codigo ? Number(l.locacao_codigo) : null,
		// Todas as locações ativas do Shopping; vazio quando a locação é da Imobiliária ou não há locação
		locacoes: (doShopping.get(Number(l.codigo)) || []).some((x) => x.codigo === Number(l.locacao_codigo)) ? doShopping.get(Number(l.codigo)) : [],
	}));
	return { total: Number(total) || 0, data };
}

// ---------------------------------------------------------------- validação

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo, { shopping }) {
	const problemas = [];
	const identificacao = String(corpo.identificacao ?? '').trim();
	if (!identificacao) problemas.push('Informe a identificação do imóvel.');
	else if (identificacao.length > 50) problemas.push('A identificação do imóvel tem no máximo 50 caracteres.');

	const filial = parseInt(corpo.filial, 10) || 0;
	if (filial <= 0) problemas.push('Informe a empresa.');
	const tipoAdmin = codigoReal(corpo.tipo_admin_codigo) || parseInt(corpo.tipo_admin_codigo, 10) || 0;
	if (tipoAdmin <= 0) problemas.push('Informe o tipo de administração (Própria ou Administrada).');

	const valor = (campo, rotulo, casas, max) => {
		const n = numero(corpo[campo]);
		if (Number.isNaN(n) || n < 0) { problemas.push(`${rotulo}: informe um número igual ou maior que zero.`); return 0; }
		if (n > max) { problemas.push(`${rotulo}: valor acima do permitido.`); return 0; }
		return arred(n, casas);
	};
	const dados = {
		identificacao,
		filial,
		tipo_admin_codigo: tipoAdmin,
		ativo: sn(corpo.ativo ?? 'S'),
		area_interna: valor('area_interna', 'Área interna', 2, 99999999),
		area_frontal: valor('area_frontal', 'Área frontal', 2, 99999999),
		valor_locacao_sugerido: valor('valor_locacao_sugerido', 'Valor sugerido para locação', 2, 99999999),
		observacao: String(corpo.observacao ?? ''),
	};
	if (shopping) {
		dados.coef_condominio = valor('coef_condominio', 'Coeficiente de condomínio', 7, 999999999);
		dados.coef_publicidade = valor('coef_publicidade', 'Coeficiente de publicidade', 7, 999999999);
		dados.coef_chamada_capital = valor('coef_chamada_capital', 'Coeficiente de chamada de capital', 7, 999999999);
		const externo = numero(corpo.codigo_externo);
		if (Number.isNaN(externo) || externo < 0 || !Number.isInteger(externo)) problemas.push('Código externo: informe um número inteiro.');
		dados.codigo_externo = Number.isInteger(externo) && externo > 0 ? externo : null;
	}

	// Proprietários
	const lista = Array.isArray(corpo.proprietarios) ? corpo.proprietarios : [];
	const proprietarios = [];
	const vistos = new Set();
	lista.forEach((p, i) => {
		const fornecedor = parseInt(p && p.fornecedor, 10) || 0;
		const quota = numero(p && p.quota);
		const taxa = numero(p && p.taxa_decimo);
		const ordem = `Proprietário ${i + 1}${fornecedor ? ` (cód. ${fornecedor})` : ''}`;
		if (fornecedor <= 0) problemas.push(`${ordem}: escolha o fornecedor.`);
		else if (vistos.has(fornecedor)) problemas.push(`${ordem}: está repetido na lista.`);
		vistos.add(fornecedor);
		if (Number.isNaN(quota) || quota <= 0 || quota > 100) problemas.push(`${ordem}: a quota deve ser maior que zero e até 100%.`);
		if (Number.isNaN(taxa) || taxa <= 0 || taxa > 100) problemas.push(`${ordem}: informe a % de taxa de administração do 13º (maior que zero e até 100).`);
		proprietarios.push({ fornecedor, quota: arred(Number(quota) || 0, 2), taxa_decimo: arred(Number(taxa) || 0, 2), principal: sn(p && p.principal) });
	});
	if (!proprietarios.length) problemas.push('Inclua ao menos um proprietário.');
	if (proprietarios.length === 1) proprietarios[0].principal = 'S';
	if (proprietarios.length > 1) {
		const principais = proprietarios.filter((p) => p.principal === 'S').length;
		if (principais !== 1) problemas.push(principais ? 'Marque só um proprietário como principal.' : 'Marque um proprietário como principal.');
	}
	const soma = arred(proprietarios.reduce((t, p) => t + p.quota, 0), 2);
	if (proprietarios.length && Math.abs(soma - 100) > 0.001) {
		problemas.push(`A soma das quotas dos proprietários deve ser 100% (está em ${soma.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%).`);
	}
	dados.proprietarios = proprietarios;

	// Anexos novos e removidos
	dados.anexos_novos = [];
	(Array.isArray(corpo.anexos_novos) ? corpo.anexos_novos : []).forEach((a, i) => {
		const descricao = String((a && a.descricao) || '').trim();
		const tipo = String((a && a.tipo) || '').trim().toUpperCase();
		const rotulo = `Anexo ${descricao || i + 1}`;
		if (!descricao) problemas.push(`Anexo ${i + 1}: informe a descrição.`);
		else if (descricao.length > 50) problemas.push(`${rotulo}: a descrição tem no máximo 50 caracteres.`);
		if (!TIPOS_ANEXO[tipo]) problemas.push(`${rotulo}: só são aceitos arquivos JPG, JPEG, BMP ou PDF.`);
		let conteudo = null;
		try { conteudo = Buffer.from(String((a && a.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64'); } catch (e) { conteudo = null; }
		if (!conteudo || !conteudo.length) problemas.push(`${rotulo}: arquivo vazio ou inválido.`);
		else if (conteudo.length > TAMANHO_MAX_ANEXO) problemas.push(`${rotulo}: o tamanho máximo do arquivo é 1,5 MB.`);
		dados.anexos_novos.push({ descricao, tipo, conteudo });
	});
	dados.anexos_remover = (Array.isArray(corpo.anexos_remover) ? corpo.anexos_remover : []).map((v) => parseInt(v, 10)).filter((v) => v > 0);
	return { dados, problemas };
}

/** Outros imóveis da empresa com a mesma identificação (sem diferenciar maiúsculas). */
async function repetidos(filial, identificacao, codigoAtual = 0) {
	if (!filial || !identificacao) return [];
	const linhas = await consultar(`SELECT ID_BOX codigo, NUMERO identificacao FROM boxes
		WHERE LIG_ID_FILIAL = :filial AND LOWER(TRIM(NUMERO)) = LOWER(:identificacao) AND ID_BOX <> :codigo ORDER BY ID_BOX LIMIT 5`,
	{ filial, identificacao: String(identificacao).trim(), codigo: codigoAtual || 0 });
	return linhas.map((l) => ({ codigo: codificar(l.codigo), identificacao: String(l.identificacao || '').trim() }));
}

/** Valida tudo; devolve { dados, avisos } ou lança ErroImovel('invalido') com a lista completa. */
async function validar(corpo, { codigoAtual = 0, antes = null, liberadas = null, shopping = false } = {}) {
	const { dados, problemas } = lerDados(corpo || {}, { shopping });

	if (dados.filial > 0) {
		const [empresa] = await consultar("SELECT FILIAL filial FROM empresas WHERE FILIAL = :filial AND COALESCE(ATIVO, 'S') <> 'N'", { filial: dados.filial });
		if (!empresa) problemas.push(`A empresa ${dados.filial} não existe ou está inativa.`);
		else if (liberadas && !liberadas.includes(dados.filial)) problemas.push(`A empresa ${dados.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	if (dados.tipo_admin_codigo > 0) {
		const [tipo] = await consultar('SELECT ID_TIPO FROM box_tipoadmin WHERE ID_TIPO = :c', { c: dados.tipo_admin_codigo });
		if (!tipo) problemas.push(`O tipo de administração ${dados.tipo_admin_codigo} não existe.`);
	}
	const codigos = dados.proprietarios.map((p) => p.fornecedor).filter((c) => c > 0);
	if (codigos.length) {
		const existentes = new Set((await consultar(`SELECT CODIGO c FROM ${filtros.publico()}.cad_forn WHERE CODIGO IN (:codigos)`, { codigos })).map((l) => Number(l.c)));
		codigos.filter((c) => !existentes.has(c)).forEach((c) => problemas.push(`O fornecedor ${c} não existe no cadastro de fornecedores.`));
	}

	if (antes) {
		const codigo = codigoReal(antes.codigo);
		// Não inativa imóvel com contrato de locação ativo (como o desktop no clique do "Ativo" e na gravação)
		const bloqueio = antes.ativo === 'S' && dados.ativo === 'N' ? bloqueioPorLocacao(antes) : '';
		if (bloqueio) problemas.push(bloqueio);
		// Proprietário retirado com contrato de administração ativo
		const ficam = new Set(codigos);
		for (const p of antes.proprietarios.filter((x) => !ficam.has(x.fornecedor))) {
			const contrato = await contratoAdmAtivoDoProprietario(codigo, p.fornecedor);
			if (contrato) problemas.push(`O proprietário ${p.fornecedor} - ${p.nome} tem o contrato de administração ${contrato} ativo neste imóvel e não pode ser retirado.`);
		}
		const existentes = new Set(antes.anexos.map((a) => a.id));
		dados.anexos_remover = dados.anexos_remover.filter((id) => existentes.has(id));
	} else {
		dados.anexos_remover = [];
	}

	if (problemas.length) throw new ErroImovel('invalido', problemas.join(' '), { erros: problemas });

	const avisos = [];
	const iguais = await repetidos(dados.filial, dados.identificacao, codigoAtual);
	if (iguais.length) avisos.push(`Já existe imóvel com a identificação "${dados.identificacao}" na empresa ${dados.filial} (código ${iguais.map((r) => r.codigo).join(', ')}).`);
	return { dados, avisos };
}

// ---------------------------------------------------------------- gravação

async function gravarProprietarios(codigo, proprietarios, transaction) {
	const atuais = await consultar('SELECT ID_CONTROLE controle, LIG_CODIGO_SOCIO fornecedor FROM box_socios WHERE LIG_ID_BOX = :codigo', { codigo }, transaction);
	const porFornecedor = new Map(atuais.map((a) => [Number(a.fornecedor), Number(a.controle)]));
	const ficam = new Set(proprietarios.map((p) => p.fornecedor));
	const remover = atuais.filter((a) => !ficam.has(Number(a.fornecedor))).map((a) => Number(a.controle));
	if (remover.length) await executar('DELETE FROM box_socios WHERE ID_CONTROLE IN (:remover)', { remover }, transaction);
	for (const p of proprietarios) {
		const valores = { codigo, fornecedor: p.fornecedor, quota: p.quota, taxa: p.taxa_decimo, principal: p.principal === 'S' ? 'True' : 'False', hoje: hoje() };
		const controle = porFornecedor.get(p.fornecedor);
		if (controle) {
			await executar(`UPDATE box_socios SET QUOTA_SOCIO = :quota, TAXA_DECIMO_PERC = :taxa, PRINCIPAL = :principal, DATA_ALTERACAO = :hoje
				WHERE ID_CONTROLE = :controle`, { ...valores, controle }, transaction);
		} else {
			await executar(`INSERT INTO box_socios (LIG_ID_BOX, LIG_CODIGO_SOCIO, QUOTA_SOCIO, TAXA_DECIMO_PERC, PRINCIPAL, DATA_CADASTRO, DATA_ALTERACAO)
				VALUES (:codigo, :fornecedor, :quota, :taxa, :principal, :hoje, :hoje)`, valores, transaction);
		}
	}
}

async function gravarAnexos(codigo, dados, transaction) {
	if (dados.anexos_remover.length) {
		await executar('DELETE FROM anexos_box WHERE LIG_ID_BOX = :codigo AND ID_ANEXO IN (:ids)', { codigo, ids: dados.anexos_remover }, transaction);
	}
	for (const a of dados.anexos_novos) {
		await executar(`INSERT INTO anexos_box (LIG_ID_BOX, DESCRICAO, TIPO_ARQUIVO, BLOB_ANEXO, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:codigo, :descricao, :tipo, :conteudo, :hoje, :hoje)`, { codigo, descricao: a.descricao, tipo: a.tipo, conteudo: a.conteudo, hoje: hoje() }, transaction);
	}
}

/** Valor anterior para o histórico de valores (box_valorlocacao), quando a tabela existe. */
async function registrarValor(codigo, valor, transaction) {
	await executar('INSERT INTO box_valorlocacao (LIG_ID_BOX, VALOR_LOCACAO_SUGERIDO, DATA_CADASTRO) VALUES (:codigo, :valor, :hoje)',
		{ codigo, valor, hoje: hoje() }, transaction).catch((e) => (ausente(e) ? null : Promise.reject(e)));
}

async function incluir(corpo, { liberadas = null } = {}) {
	const shopping = await modulos.ativo('shopping');
	const { dados, avisos } = await validar(corpo, { liberadas, shopping });
	const codigo = await principal.transaction(async (transaction) => {
		const [id] = await principal.query(`INSERT INTO boxes (NUMERO, LIG_ID_FILIAL, LIG_ID_TIPOADMIN, ATIVO, AREA_INTERNA, AREA_FRONTAL,
			VALOR_LOCACAO_SUGERIDO, DATA_ALTERACAO_VALOR, OBSERVACAO, DATA_CADASTRO, DATA_ALTERACAO
			${shopping ? ', COEF_CONDOMINIO, COEF_PUBLICIDADE, COEF_CHAMADACAPITAL, CODIGO_EXTERNO' : ''})
			VALUES (:identificacao, :filial, :tipo_admin_codigo, :ativo, :area_interna, :area_frontal, :valor_locacao_sugerido, :data_valor, :observacao, :hoje, :hoje
			${shopping ? ', :coef_condominio, :coef_publicidade, :coef_chamada_capital, :codigo_externo' : ''})`, {
			replacements: { ...dados, ativo: dados.ativo === 'S' ? 'True' : 'False', data_valor: dados.valor_locacao_sugerido > 0 ? hoje() : null, hoje: hoje() },
			type: QueryTypes.INSERT, transaction,
		});
		const novo = Number(id) || 0;
		await gravarProprietarios(novo, dados.proprietarios, transaction);
		await gravarAnexos(novo, dados, transaction);
		if (dados.valor_locacao_sugerido > 0) await registrarValor(novo, dados.valor_locacao_sugerido, transaction);
		return novo;
	});
	const depois = await lerOuFalhar(codigo);
	if (shopping) avisos.push(...(await copiarParaShoppingExterno(depois)));
	return { imovel: depois, avisos };
}

/** Devolve { antes, depois, avisos }. Os campos de shopping só mudam com o módulo ativo. */
async function alterar(id, corpo, { liberadas = null, usuario = 0 } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, liberadas);
	const shopping = await modulos.ativo('shopping');
	const { dados, avisos } = await validar(corpo, { codigoAtual: codigo, antes, liberadas, shopping });
	const valorMudou = Math.abs(dados.valor_locacao_sugerido - antes.valor_locacao_sugerido) > 0.001;
	await principal.transaction(async (transaction) => {
		await executar(`UPDATE boxes SET NUMERO = :identificacao, LIG_ID_FILIAL = :filial, LIG_ID_TIPOADMIN = :tipo_admin_codigo, ATIVO = :ativo,
			AREA_INTERNA = :area_interna, AREA_FRONTAL = :area_frontal, VALOR_LOCACAO_SUGERIDO = :valor_locacao_sugerido, OBSERVACAO = :observacao,
			DATA_ALTERACAO = :hoje, DATA_CADASTRO = IF(DATA_CADASTRO > '1900-01-01', DATA_CADASTRO, :hoje)
			${valorMudou ? ', DATA_ALTERACAO_VALOR = :hoje' : ''}
			${shopping ? ', COEF_CONDOMINIO = :coef_condominio, COEF_PUBLICIDADE = :coef_publicidade, COEF_CHAMADACAPITAL = :coef_chamada_capital, CODIGO_EXTERNO = :codigo_externo' : ''}
			WHERE ID_BOX = :codigo`, { ...dados, ativo: dados.ativo === 'S' ? 'True' : 'False', hoje: hoje(), codigo }, transaction);
		await gravarProprietarios(codigo, dados.proprietarios, transaction);
		await gravarAnexos(codigo, dados, transaction);
		if (valorMudou) await registrarValor(codigo, dados.valor_locacao_sugerido, transaction);
	});
	const depois = await lerOuFalhar(codigo);
	if (shopping) {
		await historicoShopping(antes, depois, usuario);
		avisos.push(...(await copiarParaShoppingExterno(depois)));
	}
	return { antes, depois, avisos };
}

/** Ativa ou inativa (Mais ações). Inativar imóvel com locação ativa é barrado, como no desktop. */
async function mudarSituacao(id, ativo, { liberadas = null } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, liberadas);
	const novo = sn(ativo);
	const bloqueio = novo === 'N' ? bloqueioPorLocacao(antes) : '';
	if (bloqueio) throw new ErroImovel('invalido', bloqueio);
	if (novo !== antes.ativo) {
		await executar('UPDATE boxes SET ATIVO = :ativo, DATA_ALTERACAO = :hoje WHERE ID_BOX = :codigo', { ativo: novo === 'S' ? 'True' : 'False', hoje: hoje(), codigo });
	}
	return { antes, depois: await lerOuFalhar(codigo) };
}

// ---------------------------------------------------------------- shopping

/** Histórico do box (box_historico) das mudanças de coeficiente e de proprietário principal, como o desktop. */
async function historicoShopping(antes, depois, usuario) {
	const fmt = (v) => Number(v || 0).toFixed(6);
	const principalDe = (r) => (r.proprietarios.find((p) => p.principal === 'S') || {}).fornecedor || 0;
	const linhas = [];
	if (fmt(antes.coef_condominio) !== fmt(depois.coef_condominio)) linhas.push(`Alteração do Coeficiente do Condomínio. De: ${fmt(antes.coef_condominio)} para: ${fmt(depois.coef_condominio)}`);
	if (fmt(antes.coef_publicidade) !== fmt(depois.coef_publicidade)) linhas.push(`Alteração do Coeficiente de Publicidade. De: ${fmt(antes.coef_publicidade)} para: ${fmt(depois.coef_publicidade)}`);
	if (principalDe(antes) !== principalDe(depois)) linhas.push(`Alteração do Sócio. De: ${principalDe(antes)} para: ${principalDe(depois)}`);
	for (const historico of linhas) {
		await executar(`INSERT INTO box_historico (ID_BOX, TIPO_MVTO, HISTORICO, DATA_MVTO, HORA_MVTO, ID_USUARIO)
			VALUES (:box, 'C', :historico, :hoje, :hora, :usuario)`, { box: codigoReal(depois.codigo), historico, hoje: hoje(), hora: agoraHora(), usuario: Number(usuario) || 0 })
			.catch((e) => (ausente(e) ? null : Promise.reject(e)));
	}
}

/**
 * Copia áreas e coeficientes para a base externa do shopping (parâmetros HOSTNAME/DATABASE/PORTA_EXTERNO_SHOPPING),
 * quando o imóvel tem código externo, como atualizarShoppingExterno do desktop. Falha não desfaz a gravação: volta
 * como aviso. Usa o mesmo usuário de banco da API.
 */
async function copiarParaShoppingExterno(imovel) {
	if (!(imovel.codigo_externo > 0)) return [];
	let parametros = null;
	try {
		[parametros] = await consultar('SELECT HOSTNAME_EXTERNO_SHOPPING host, DATABASE_EXTERNO_SHOPPING banco, PORTA_EXTERNO_SHOPPING porta FROM parametros LIMIT 1');
	} catch (e) {
		if (!ausente(e)) throw e;
	}
	if (!parametros || !String(parametros.host || '').trim() || !String(parametros.banco || '').trim()) {
		return [`O imóvel tem o código externo ${imovel.codigo_externo}, mas a base externa do shopping não está configurada em Parâmetros do sistema; as áreas e os coeficientes não foram copiados.`];
	}
	const mysql = require('mysql2/promise');
	let conexao = null;
	try {
		conexao = await mysql.createConnection({
			host: String(parametros.host).trim(), port: Number(parametros.porta) || 3306,
			user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: `${String(parametros.banco).trim()}_shopping`, connectTimeout: 10000,
		});
		const [r] = await conexao.execute('UPDATE boxes SET AREA_INTERNA = ?, AREA_FRONTAL = ?, COEF_CONDOMINIO = ?, COEF_PUBLICIDADE = ? WHERE CODIGO = ?',
			[imovel.area_interna, imovel.area_frontal, imovel.coef_condominio, imovel.coef_publicidade, imovel.codigo_externo]);
		if (!r.affectedRows) return [`O imóvel ${imovel.codigo_externo} não foi encontrado na base externa do shopping.`];
		await conexao.execute(`INSERT INTO \`${String(parametros.banco).trim()}_vendas\`.log (APELIDO, COMPUTADOR, DATA, HORA, ACAO, HISTORICO) VALUES (?, ?, ?, ?, '5', ?)`,
			['SAXWEB', 'MaestriaTech', hoje(), agoraHora(), `O BOX ${imovel.codigo_externo} FOI ATUALIZADO PELO MaestriaTech EXTERNO.`]).catch(() => null);
		return [];
	} catch (erro) {
		return [`Não foi possível atualizar o imóvel na base externa do shopping: ${erro.message}`];
	} finally {
		if (conexao) await conexao.end().catch(() => null);
	}
}

/** Soma dos coeficientes dos outros imóveis ativos da empresa (os totais do desktop somam o do imóvel aberto). */
async function totaisCoeficientes(filial, codigoAtual = 0) {
	const [t] = await consultar(`SELECT COALESCE(SUM(COEF_CONDOMINIO), 0) condominio, COALESCE(SUM(COEF_PUBLICIDADE), 0) publicidade,
		COALESCE(SUM(COEF_CHAMADACAPITAL), 0) chamada_capital FROM boxes WHERE ID_BOX <> :codigo AND ATIVO = 'True' AND LIG_ID_FILIAL = :filial`,
	{ codigo: codigoAtual || 0, filial: Number(filial) || 0 });
	return { condominio: Number(t.condominio) || 0, publicidade: Number(t.publicidade) || 0, chamada_capital: Number(t.chamada_capital) || 0 };
}

// ---------------------------------------------------------------- exclusão

const cacheColunas = new Map();
/** USOS que existem nesta base (tabela e colunas), com cache por banco. */
async function usosDaBase() {
	const banco = `${bancoEmpresa.prefixo()}_principal`;
	if (!cacheColunas.has(banco)) {
		const linhas = await consultar(`SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN (:tabelas)`,
			{ banco, tabelas: USOS.map((u) => u.tabela) });
		const existe = new Set(linhas.map((l) => `${l.t}.${l.c}`.toLowerCase()));
		cacheColunas.set(banco, USOS.filter((u) => existe.has(`${u.tabela}.${u.coluna}`.toLowerCase()) && (!u.tipo || existe.has(`${u.tabela}.tipo_imovel`))));
	}
	return cacheColunas.get(banco);
}

/** Usos de cada imóvel: Map código → ['2 contrato(s) de locação', ...]. */
async function usos(codigos) {
	const porCodigo = new Map();
	for (const u of await usosDaBase()) {
		const linhas = await consultar(`SELECT ${u.coluna} codigo, COUNT(*) qtd FROM ${u.tabela} WHERE ${u.coluna} IN (:codigos) ${u.tipo ? "AND TIPO_IMOVEL = 'B'" : ''} GROUP BY ${u.coluna}`, { codigos })
			.catch((e) => (ausente(e) ? [] : Promise.reject(e)));
		for (const l of linhas) {
			const lista = porCodigo.get(Number(l.codigo)) || [];
			lista.push(`${Number(l.qtd).toLocaleString('pt-BR')} ${u.nome}`);
			porCodigo.set(Number(l.codigo), lista);
		}
	}
	return porCodigo;
}

const descrever = (r) => `${r.identificacao} (cód. ${r.codigo}, empresa ${r.filial})`;

/** Exclui os imóveis informados, tudo ou nada (409 com os que têm movimento). Devolve os registros excluídos. */
async function excluir(ids, { liberadas = null } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroImovel('invalido', 'Informe os imóveis a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c, liberadas)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroImovel('nao_encontrado', `Imóvel(is) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, nome: r.identificacao, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroImovel('em_uso', `Nenhum imóvel foi excluído. Com movimento: ${lista}. Desmarque esses imóveis e exclua os demais, ou inative-os.`, { bloqueados });
	}

	await principal.transaction(async (transaction) => {
		for (const tabela of ['box_socios', 'anexos_box', 'box_subbox', 'box_valorlocacao']) {
			await executar(`DELETE FROM ${tabela} WHERE LIG_ID_BOX IN (:codigos)`, { codigos }, transaction).catch((e) => (ausente(e) ? null : Promise.reject(e)));
		}
		await executar('DELETE FROM boxes WHERE ID_BOX IN (:codigos)', { codigos }, transaction);
	});
	return registros;
}

// ---------------------------------------------------------------- consultas auxiliares

/** Conteúdo de um anexo (para abrir/baixar). */
async function anexo(id, anexoId, liberadas = null) {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, liberadas);
	const [a] = await consultar('SELECT DESCRICAO descricao, UPPER(TIPO_ARQUIVO) tipo, BLOB_ANEXO conteudo FROM anexos_box WHERE ID_ANEXO = :anexo AND LIG_ID_BOX = :codigo',
		{ anexo: parseInt(anexoId, 10) || 0, codigo });
	if (!a || !a.conteudo) throw new ErroImovel('nao_encontrado', 'Anexo não encontrado.');
	return { descricao: a.descricao || 'anexo', tipo: a.tipo || '', mime: TIPOS_ANEXO[a.tipo] || 'application/octet-stream', conteudo: a.conteudo };
}

/** Histórico de reajustes do aluguel do imóvel (mvto_reajustes), como a consulta do desktop. */
async function reajustes(id, liberadas = null) {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, liberadas);
	const linhas = await consultar(`SELECT M.LIG_ID_REAJUSTE reajuste, M.LIG_ID_LOCACAO locacao, M.VALOR_ANTERIOR anterior, M.VALOR_REAJUSTADO reajustado,
		${dataSql('M.DATA_CALCULO')} data, M.DEFINITIVO definitivo, R.VALOR_INDICE indice, R.OBSERVACAO observacao
		FROM mvto_reajustes M LEFT JOIN reajuste_aluguel R ON R.ID_REAJUSTE = M.LIG_ID_REAJUSTE
		WHERE M.LIG_ID_IMOVEL = :codigo AND M.TIPO_IMOVEL = 'B' ORDER BY M.DATA_CALCULO DESC, M.ID_CONTROLE DESC`, { codigo })
		.catch((e) => (ausente(e) ? [] : Promise.reject(e)));
	return linhas.map((l) => ({
		...l, anterior: Number(l.anterior) || 0, reajustado: Number(l.reajustado) || 0, indice: l.indice === null ? null : Number(l.indice),
		definitivo: /^(s|t)/i.test(String(l.definitivo || '')) ? 'S' : 'N', observacao: l.observacao || '',
	}));
}

/** Histórico do box (shopping). */
async function historico(id, liberadas = null) {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, liberadas);
	const linhas = await consultar(`SELECT h.TIPO_MVTO tipo, h.HISTORICO historico, ${dataSql('h.DATA_MVTO')} data, TIME_FORMAT(h.HORA_MVTO, '%H:%i') hora,
		h.ID_USUARIO usuario FROM box_historico h WHERE (h.ID_BOX = :codigo OR h.HISTORICO LIKE :adicionado) AND ${boxCerto('h')} = :codigo ORDER BY h.DATA_MVTO DESC, h.HORA_MVTO DESC`, { codigo, adicionado: `${ADICIONADO}${codigo}/%` })
		.catch((e) => (ausente(e) ? [] : Promise.reject(e)));
	return linhas;
}

/**
 * Dados dos relatórios da listagem (modelos do desktop relatorioImoveis.fr3 e relatorioBoxPorProprietario.fr3):
 * os imóveis dos filtros da tela (ou só os selecionados, em ids), na ordem empresa + identificação, cada um com os
 * proprietários (nome, documento, quota, taxa do 13º e principal). O agrupamento é feito na tela do relatório.
 */
async function relatorio(q, { permitido, liberadas = null }) {
	const extras = ['coef_condominio', 'coef_publicidade', 'coef_chamada_capital', 'data_cadastro'].join(',');
	const { data } = await listar({ ...q, colunas: extras, limit: -1, offset: 0, somente_total: undefined,
		ordem: JSON.stringify([{ campo: 'filial', ordem: 'asc' }]) }, { permitido, liberadas });
	const codigos = data.map((r) => codigoReal(r.codigo)).filter((c) => c > 0);
	const socios = codigos.length
		? await consultar(`SELECT s.LIG_ID_BOX imovel, s.LIG_CODIGO_SOCIO fornecedor, TRIM(f.RAZAO_SOCIAL) nome, TRIM(f.NOME_FANTASIA) fantasia, f.CNPJ cnpj,
			s.QUOTA_SOCIO quota, s.TAXA_DECIMO_PERC taxa_decimo, IF(s.PRINCIPAL = 'True', 'S', 'N') principal
			FROM box_socios s LEFT JOIN ${filtros.publico()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO
			WHERE s.LIG_ID_BOX IN (:codigos) ORDER BY s.PRINCIPAL = 'True' DESC, f.RAZAO_SOCIAL, s.ID_CONTROLE`, { codigos })
		: [];
	const porImovel = new Map();
	socios.forEach((s) => {
		const lista = porImovel.get(Number(s.imovel)) || [];
		lista.push({ fornecedor: Number(s.fornecedor) || 0, nome: s.nome || '', fantasia: s.fantasia || '', cnpj: s.cnpj || '',
			quota: Number(s.quota) || 0, taxa_decimo: Number(s.taxa_decimo) || 0, principal: s.principal });
		porImovel.set(Number(s.imovel), lista);
	});
	const imoveis = data.sort((a, b) => a.filial - b.filial || a.identificacao.localeCompare(b.identificacao, 'pt-BR', { numeric: true }))
		.map(({ col_coef_condominio: cc, col_coef_publicidade: cp, col_coef_chamada_capital: ch, col_data_cadastro: dc, ...r }) => ({
			...r, coef_condominio: Number(cc) || 0, coef_publicidade: Number(cp) || 0, coef_chamada_capital: Number(ch) || 0, data_cadastro: dc || null,
			proprietarios: porImovel.get(codigoReal(r.codigo)) || [],
		}));
	return { imoveis, shopping: await modulos.ativo('shopping') };
}

/**
 * Resumo para a prévia da listagem. permissoes: { locacao, locacao_shopping, contrato, reajuste } (true = pode ver).
 * As locações do Shopping aparecem para quem tem a consulta dos contratos da Imobiliária ou das locações do Shopping.
 */
async function resumo(id, liberadas, permissoes) {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, liberadas);
	const [contrato] = permissoes.contrato
		? await consultar(`SELECT C.ID_CONTRATO codigo, ${dataSql('C.DATA_VIGENCIA_INICIAL')} inicio, ${dataSql('C.DATA_VIGENCIA_FINAL')} fim, C.VALOR_TAXA_ADM taxa
			FROM contrato_adm C WHERE C.TIPO_IMOVEL = 'B' AND C.LIG_ID_IMOVEL = :codigo AND C.ATIVO = 'True' ORDER BY C.ID_CONTRATO DESC LIMIT 1`, { codigo })
			.catch((e) => (ausente(e) ? [] : Promise.reject(e)))
		: [null];
	const [{ qtd: locacoes } = { qtd: 0 }] = permissoes.locacao
		? await consultar("SELECT COUNT(DISTINCT LIG_ID_LOCACAO) qtd FROM locacao_imoveis WHERE TIPO_IMOVEL = 'B' AND LIG_ID_IMOVEL = :codigo", { codigo })
			.catch((e) => (ausente(e) ? [{ qtd: 0 }] : Promise.reject(e)))
		: [{ qtd: 0 }];
	const shopping = await modulos.ativo('shopping');
	const veShopping = shopping && (permissoes.locacao || permissoes.locacao_shopping);
	const [{ qtd: locacoesShopping } = { qtd: 0 }] = veShopping
		? await consultar(`SELECT COUNT(DISTINCT sb.ID_LOCACAO) qtd FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO
			WHERE sb.ID_BOX = :codigo${liberadas ? (liberadas.length ? ` AND sl.ID_FILIAL IN (${liberadas.map(Number).join(',')})` : ' AND 1 = 0') : ''}`, { codigo })
			.catch((e) => (ausente(e) ? [{ qtd: 0 }] : Promise.reject(e)))
		: [{ qtd: 0 }];
	const { anexos, locacoes: ativas, locacoes_outras_empresas: outras, ...resto } = r;
	const visiveis = ativas.filter((l) => (l.shopping ? veShopping : permissoes.locacao));
	return {
		...resto,
		qtd_anexos: anexos.length,
		locacao: permissoes.locacao || veShopping
			? { atual: visiveis[0] || null, atuais: visiveis, outras_empresas: outras, total: (Number(locacoes) || 0) + (Number(locacoesShopping) || 0) }
			: { bloqueado: true, shopping },
		contrato_adm: permissoes.contrato ? (contrato ? { ...contrato, taxa: Number(contrato.taxa) || 0 } : null) : { bloqueado: true },
		reajuste: permissoes.reajuste
			? { valor: r.valor_ultimo_reajuste, data: r.data_ultimo_reajuste }
			: { bloqueado: true },
	};
}

/**
 * Opções do formulário: empresas liberadas, tipos de administração (com a empresa de cada um), se o cliente tem
 * Shopping e a empresa sugerida para o cadastro novo (a do login, como o desktop com o parâmetro EXIGIR_EMPRESA).
 */
async function opcoes(empresas, filialDoLogin) {
	const tipos = await consultar(`SELECT t.ID_TIPO codigo, t.TIPOADM tipo, t.LIG_ID_FILIAL filial, ${nomeEmpresa} empresa_nome
		FROM box_tipoadmin t LEFT JOIN empresas e ON e.FILIAL = t.LIG_ID_FILIAL ORDER BY t.LIG_ID_FILIAL, t.TIPOADM, t.ID_TIPO`);
	const padrao = empresas.some((e) => e.filial === Number(filialDoLogin)) ? Number(filialDoLogin) : (empresas[0] ? empresas[0].filial : null);
	return {
		empresas,
		padrao,
		shopping: await modulos.ativo('shopping'),
		tipos: tipos.map((t) => ({ codigo: Number(t.codigo), tipo: t.tipo, tipo_nome: TIPOS[t.tipo] || t.tipo, filial: Number(t.filial) || 0, empresa_nome: String(t.empresa_nome || '').trim() })),
	};
}

module.exports = {
	ErroImovel, TIPOS, TIPOS_ANEXO, ler: lerOuFalhar, listar, lerDados, validar, repetidos, incluir, alterar, mudarSituacao, excluir, usos,
	anexo, reajustes, historico, resumo, relatorio, opcoes, totaisCoeficientes, descrever, locacoesDosBoxes,
};
