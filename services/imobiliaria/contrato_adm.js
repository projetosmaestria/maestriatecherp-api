const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/contrato_adm_filtros');

/*
 * Imobiliária > Contratos de administração (SAX desktop: IMOBILIARIA/forms_cadastro/u_cadastroContratoAdm.pas,
 * forms_consulta/u_consultaContratoAdm.pas, forms_cadastro/u_cancelarContratoAdm.pas e
 * data_module/u_dm_contratoAdm.pas): regras do contrato, sem HTTP.
 *   - empresa (existente e liberada ao usuário), imóvel (box ativo e administrado: imóvel de tipo Própria não precisa
 *     de contrato) e vigência (final igual ou depois da inicial) obrigatórios; duração em anos (mínimo 1);
 *   - um único contrato ativo por imóvel (na duplicação, o contrato de origem fica fora da conferência);
 *   - proprietários do repasse (fornecedores existentes, sem repetir): quota e taxa de administração maiores que zero,
 *     quotas somando 100% e um único principal (com um só proprietário, ele é o principal);
 *   - item da lista de serviços, tributação do município e item NBS conferidos nos cadastros (0 = sem);
 *   - contrato com movimento nas ordens de repasse não troca de imóvel nem de empresa;
 *   - exclusão: contrato com movimento nas ordens de repasse (mvto_contrato_adm) ou extra faturado não é excluído
 *     (o caminho é cancelar); sem movimento, saem junto repasses, extras e anexos, numa transação, com o registro em
 *     contrato_adm_auditoria como o desktop;
 *   - cancelamento com motivo: extras não faturados viram cancelados, data do cancelamento e contrato inativo;
 *   - duplicação: contrato novo com os dados do de origem (sem vigência), que recebe a data da duplicação;
 *   - anexos JPG, JPEG ou PDF de até 1,5 MB, gravados em anexos_contrato_adm como no desktop.
 * Contratos de empresas não liberadas ao usuário não aparecem e respondem "não encontrado".
 */

class ErroContrato extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SQL = filtros.SQL;
const TIPOS_ANEXO = { '.JPG': 'image/jpeg', '.JPEG': 'image/jpeg', '.PDF': 'application/pdf' };
const TAMANHO_MAX_ANEXO = 1.5 * 1024 * 1024;
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];
const SITUACOES_EXTRA = { A: 'Em aberto', P: 'Prévia', F: 'Faturado', C: 'Cancelado' };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agoraHora = () => new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false });
const dataSql = filtros.dataSql;
const dataValida = filtros.dataValida;
const ausente = (erro) => TABELA_AUSENTE.includes(erro && (erro.original || erro).code);
const semTabela = (padrao) => (e) => (ausente(e) ? padrao : Promise.reject(e));
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};
const arred = (v, casas) => Math.round(v * 10 ** casas) / 10 ** casas;
const sn = (v) => (v === true || ['S', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase()) ? 'S' : 'N');
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const nomeEmpresa = "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL))";
const fmt = (v, casas = 2) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });

// ---------------------------------------------------------------- leitura

/** Imóvel (box ou sub-box antigo) com o tipo de administração. */
async function dadosImovel(codigo, tipo = 'B', transaction) {
	if (!codigo) return null;
	const [i] = tipo === 'S'
		? await consultar(`SELECT s.ID_SUBBOX codigo, TRIM(s.IDENTIFICACAO) nome, s.AREA_INTERNA area, s.VALOR_LOCACAO_SUGERIDO valor_sugerido,
			IF(s.ATIVO = 'True', 'S', 'N') ativo, b.LIG_ID_FILIAL filial, COALESCE(t.TIPOADM, '') tipo_admin
			FROM box_subbox s LEFT JOIN boxes b ON b.ID_BOX = s.LIG_ID_BOX LEFT JOIN box_tipoadmin t ON t.ID_TIPO = s.LIG_ID_TIPOADMIN
			WHERE s.ID_SUBBOX = :codigo`, { codigo }, transaction).catch(semTabela([]))
		: await consultar(`SELECT b.ID_BOX codigo, TRIM(b.NUMERO) nome, b.AREA_INTERNA area, b.VALOR_LOCACAO_SUGERIDO valor_sugerido,
			IF(b.ATIVO = 'True', 'S', 'N') ativo, b.LIG_ID_FILIAL filial, COALESCE(t.TIPOADM, '') tipo_admin
			FROM boxes b LEFT JOIN box_tipoadmin t ON t.ID_TIPO = b.LIG_ID_TIPOADMIN WHERE b.ID_BOX = :codigo`, { codigo }, transaction);
	if (!i) return null;
	return {
		codigo: Number(i.codigo), nome: i.nome || '', tipo, area: Number(i.area) || 0, valor_sugerido: Number(i.valor_sugerido) || 0,
		ativo: i.ativo, filial: Number(i.filial) || 0, tipo_admin: i.tipo_admin || '',
		tipo_admin_nome: { P: 'Própria', A: 'Administrada' }[i.tipo_admin] || '',
	};
}

/** Contrato de locação ativo mais recente do imóvel (DadosLocacao do desktop), ou null. */
async function locacaoAtiva(imovel, tipo = 'B') {
	if (!imovel) return null;
	const [l] = await consultar(`SELECT l.ID_LOCACAO codigo, l.LIG_ID_LOCATARIO locatario, TRIM(c.NOME) locatario_nome, TRIM(c.APELIDO) locatario_fantasia,
		li.VALOR_LOCACAO valor, ${dataSql('l.DATA_VIGENCIA_INICIAL')} inicio, ${dataSql('l.DATA_VIGENCIA_FINAL')} fim
		FROM locacao_imoveis li JOIN locacoes l ON l.ID_LOCACAO = li.LIG_ID_LOCACAO
		LEFT JOIN ${filtros.publico()}.cad_clie c ON c.CODIGO = l.LIG_ID_LOCATARIO
		WHERE li.TIPO_IMOVEL = :tipo AND li.LIG_ID_IMOVEL = :imovel AND l.ATIVO = 'True' ORDER BY l.ID_LOCACAO DESC LIMIT 1`, { imovel, tipo })
		.catch(semTabela([]));
	return l ? { ...l, valor: Number(l.valor) || 0, locatario: Number(l.locatario) || 0, locatario_nome: l.locatario_nome || '', locatario_fantasia: l.locatario_fantasia || '' } : null;
}

/** Contrato de administração ativo do imóvel, fora os informados em `ignorar`. */
async function contratoAtivoDoImovel(imovel, tipo, ignorar = [], transaction) {
	const fora = ignorar.filter((c) => c > 0);
	const [c] = await consultar(`SELECT ID_CONTRATO codigo, ${dataSql('DATA_VIGENCIA_INICIAL')} inicio, ${dataSql('DATA_VIGENCIA_FINAL')} fim FROM contrato_adm
		WHERE LIG_ID_IMOVEL = :imovel AND TIPO_IMOVEL = :tipo AND ATIVO = 'True' ${fora.length ? `AND ID_CONTRATO NOT IN (${fora.join(',')})` : ''}
		ORDER BY ID_CONTRATO DESC LIMIT 1`, { imovel, tipo }, transaction);
	return c || null;
}

/** Registro completo no formato da tela (sem o conteúdo dos anexos). */
async function ler(codigo, liberadas = null) {
	const [a] = await consultar(`SELECT a.ID_CONTRATO codigo, a.LIG_ID_FILIAL filial, ${nomeEmpresa} empresa_nome, a.LIG_ID_IMOVEL imovel, a.TIPO_IMOVEL tipo_imovel,
		${dataSql('a.DATA_VIGENCIA_INICIAL')} vigencia_inicial, ${dataSql('a.DATA_VIGENCIA_FINAL')} vigencia_final, a.DURACAO_CONTRATO duracao,
		${dataSql('a.DATA_CANCELAMENTO')} data_cancelamento, IF(a.ATIVO = 'True', 'S', 'N') ativo, a.PERC_TAXA_ADM13 perc_taxa_adm13,
		IF(a.DISTRIBUIR_REPASSE = 'S', 'S', 'N') distribuir_repasse, IF(a.ALUGUEL_GARANTIDO = 'S', 'S', 'N') aluguel_garantido,
		a.VALOR_ALUGUEL valor_aluguel, IF(a.AGRUPAR_BOLETO = 'S', 'S', 'N') agrupar_boleto, ${dataSql('a.DATA_DUPLICACAO')} data_duplicacao,
		COALESCE(a.ITEM_SERVICO, 0) item_servico, COALESCE(a.TRIBUTACAO_MUNICIPIO_ID, 0) tributacao_municipio_id, COALESCE(a.ITEM_SERVICO_NBS, 0) item_servico_nbs,
		${dataSql('a.DATA_CADASTRO')} data_cadastro, ${dataSql('a.DATA_ALTERACAO')} data_alteracao
		FROM contrato_adm a LEFT JOIN empresas e ON e.FILIAL = a.LIG_ID_FILIAL WHERE a.ID_CONTRATO = :codigo`, { codigo });
	if (!a || (liberadas && !liberadas.includes(Number(a.filial)))) return null;

	const tipo = a.tipo_imovel === 'S' ? 'S' : 'B';
	const [imovel, proprietarios, anexos, servico, nbs, tributacao, locacao] = await Promise.all([
		dadosImovel(Number(a.imovel) || 0, tipo),
		consultar(`SELECT r.ID_CONTROLE controle, r.LIG_ID_PROPRIETARIO fornecedor, TRIM(f.RAZAO_SOCIAL) nome, TRIM(f.NOME_FANTASIA) fantasia, f.CNPJ cnpj,
			r.QUOTA quota, r.PERC_TAXA_ADM taxa_adm, IF(r.PRINCIPAL = 'True', 'S', 'N') principal, IF(r.REPASSAR = 'N', 'N', 'S') repassar
			FROM contrato_adm_repasse r LEFT JOIN ${filtros.publico()}.cad_forn f ON f.CODIGO = r.LIG_ID_PROPRIETARIO
			WHERE r.LIG_ID_CONTRATO = :codigo ORDER BY ${filtros.ORDEM_PRINCIPAL}`, { codigo }),
		consultar(`SELECT ID_ANEXO id, DESCRICAO descricao, UPPER(TIPO_ARQUIVO) tipo, LENGTH(BLOB_ANEXO) tamanho, ${dataSql('DATA_CADASTRO')} data_cadastro
			FROM anexos_contrato_adm WHERE LIG_ID_CONTRATO = :codigo ORDER BY ID_ANEXO`, { codigo }).catch(semTabela([])),
		Number(a.item_servico) ? consultar(`SELECT CODIGO codigo, TRIM(CODIGO_SERVICO) codigo_servico, DESCRICAO descricao FROM ${filtros.publico()}.lista_servicos WHERE CODIGO = :c`,
			{ c: Number(a.item_servico) }).catch(semTabela([])) : [],
		Number(a.item_servico_nbs) ? consultar(`SELECT ID codigo, TRIM(CODIGO_SERVICO_NBS) codigo_nbs, DESCRICAO descricao FROM ${filtros.publico()}.lista_servicos_nbs WHERE ID = :c`,
			{ c: Number(a.item_servico_nbs) }).catch(semTabela([])) : [],
		Number(a.tributacao_municipio_id) ? consultar('SELECT ID id, CODIGO_TRIBUTACAO_MUNICIPIO codigo, DESCRICAO descricao FROM tributacao_municipio WHERE ID = :c',
			{ c: Number(a.tributacao_municipio_id) }).catch(semTabela([])) : [],
		locacaoAtiva(Number(a.imovel) || 0, tipo),
	]);

	return {
		...a,
		codigo: codificar(a.codigo),
		filial: Number(a.filial) || 0,
		empresa_nome: String(a.empresa_nome || '').trim(),
		imovel: Number(a.imovel) || 0,
		tipo_imovel: tipo,
		imovel_nome: imovel ? imovel.nome : '',
		imovel_area: imovel ? imovel.area : 0,
		imovel_tipo_admin: imovel ? imovel.tipo_admin : '',
		imovel_ativo: imovel ? imovel.ativo : 'N',
		duracao: Number(a.duracao) || 0,
		perc_taxa_adm13: Number(a.perc_taxa_adm13) || 0,
		valor_aluguel: Number(a.valor_aluguel) || 0,
		cancelado: a.data_cancelamento ? 'S' : 'N',
		situacao: a.data_cancelamento ? 'C' : a.ativo === 'S' ? 'A' : 'I',
		item_servico: Number(a.item_servico) || 0,
		item_servico_codigo: servico[0] ? servico[0].codigo_servico : '',
		item_servico_descricao: servico[0] ? servico[0].descricao || '' : '',
		tributacao_municipio_id: Number(a.tributacao_municipio_id) || 0,
		tributacao_municipio: tributacao[0] ? `${tributacao[0].codigo} - ${tributacao[0].descricao || ''}`.trim() : '',
		item_servico_nbs: Number(a.item_servico_nbs) || 0,
		item_servico_nbs_codigo: nbs[0] ? nbs[0].codigo_nbs : '',
		item_servico_nbs_descricao: nbs[0] ? nbs[0].descricao || '' : '',
		proprietarios: proprietarios.map((p) => ({
			...p,
			fornecedor: Number(p.fornecedor) || 0,
			nome: p.nome || '',
			fantasia: p.fantasia || '',
			cnpj: p.cnpj || '',
			quota: Number(p.quota) || 0,
			taxa_adm: Number(p.taxa_adm) || 0,
		})),
		anexos: anexos.map((x) => ({ ...x, tamanho: Number(x.tamanho) || 0, descricao: x.descricao || '', tipo: x.tipo || '' })),
		locacao,
	};
}

async function lerOuFalhar(codigo, liberadas = null) {
	const r = await ler(codigo, liberadas);
	if (!r) throw new ErroContrato('nao_encontrado', `Contrato de administração ${codigo} não encontrado.`);
	return r;
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'a.ID_CONTRATO',
	imovel: 'imovel_nome',
	proprietario: 'proprietario_nome',
	vigencia_final: 'a.DATA_VIGENCIA_FINAL',
	vigencia_inicial: 'a.DATA_VIGENCIA_INICIAL',
	valor_aluguel: 'a.VALOR_ALUGUEL',
	taxa: 'taxa_principal',
	situacao: 'situacao',
	filial: 'a.LIG_ID_FILIAL',
	aluguel_garantido: 'a.ALUGUEL_GARANTIDO',
	qtd_proprietarios: 'qtd_proprietarios',
	duracao: 'a.DURACAO_CONTRATO',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, a.ID_CONTRATO DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, a.ID_CONTRATO DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'a.ID_CONTRATO DESC';
}

/**
 * Listagem: busca (número, imóvel, proprietário ou empresa, como o desktop), filtros da barra (empresa, situação,
 * vigência, aluguel garantido, imóvel, proprietário), filtro avançado, colunas escolhidas, ordem e página.
 * liberadas: empresas do usuário (null = todas).
 */
async function listar(q, { permitido, liberadas = null }) {
	const where = ['a.ID_CONTRATO <> 0'];
	const repl = {};
	if (liberadas) where.push(liberadas.length ? `a.LIG_ID_FILIAL IN (${liberadas.map(Number).join(',')})` : '1 = 0');
	if (parseInt(q.filial, 10) > 0) { where.push('a.LIG_ID_FILIAL = :filial'); repl.filial = parseInt(q.filial, 10); }
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `a.ID_CONTRATO IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.situacao === 'A') where.push(`a.ATIVO = 'True' AND NOT ${dataValida('a.DATA_CANCELAMENTO')}`);
	if (q.situacao === 'I') where.push(`a.ATIVO <> 'True' AND NOT ${dataValida('a.DATA_CANCELAMENTO')}`);
	if (q.situacao === 'C') where.push(dataValida('a.DATA_CANCELAMENTO'));
	if (q.vigencia === 'vigente') where.push('a.DATA_VIGENCIA_INICIAL <= CURDATE() AND a.DATA_VIGENCIA_FINAL >= CURDATE()');
	if (q.vigencia === 'a_vencer') where.push('a.DATA_VIGENCIA_FINAL BETWEEN CURDATE() AND CURDATE() + INTERVAL 90 DAY');
	if (q.vigencia === 'vencida') where.push(`${dataValida('a.DATA_VIGENCIA_FINAL')} AND a.DATA_VIGENCIA_FINAL < CURDATE()`);
	if (q.garantido === 'S') where.push("a.ALUGUEL_GARANTIDO = 'S'");
	if (q.garantido === 'N') where.push("COALESCE(a.ALUGUEL_GARANTIDO, 'N') <> 'S'");
	if (parseInt(q.imovel, 10) > 0) { where.push("a.LIG_ID_IMOVEL = :imovel AND a.TIPO_IMOVEL = 'B'"); repl.imovel = parseInt(q.imovel, 10); }
	if (parseInt(q.proprietario, 10) > 0) {
		where.push('EXISTS (SELECT 1 FROM contrato_adm_repasse rp WHERE rp.LIG_ID_CONTRATO = a.ID_CONTRATO AND rp.LIG_ID_PROPRIETARIO = :proprietario)');
		repl.proprietario = parseInt(q.proprietario, 10);
	}

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = [`COALESCE(${SQL.imovel()}, '') LIKE :texto`,
			`EXISTS (SELECT 1 FROM contrato_adm_repasse rp JOIN ${filtros.publico()}.cad_forn f ON f.CODIGO = rp.LIG_ID_PROPRIETARIO WHERE rp.LIG_ID_CONTRATO = a.ID_CONTRATO AND (f.RAZAO_SOCIAL LIKE :texto OR f.NOME_FANTASIA LIKE :texto))`,
			`COALESCE(${SQL.empresa()}, '') LIKE :texto`];
		if (/^\d+$/.test(texto)) { busca.push('a.ID_CONTRATO = :codigoBusca'); repl.codigoBusca = codigoReal(texto); }
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroContrato('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM contrato_adm a WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT a.ID_CONTRATO codigo, a.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome, a.LIG_ID_IMOVEL imovel, a.TIPO_IMOVEL tipo_imovel,
		${SQL.imovel()} imovel_nome, ${dataSql('a.DATA_VIGENCIA_INICIAL')} vigencia_inicial, ${dataSql('a.DATA_VIGENCIA_FINAL')} vigencia_final,
		a.DURACAO_CONTRATO duracao, a.VALOR_ALUGUEL valor_aluguel, IF(a.ALUGUEL_GARANTIDO = 'S', 'S', 'N') aluguel_garantido, ${SQL.situacao()} situacao,
		${dataSql('a.DATA_CANCELAMENTO')} data_cancelamento_grid, ${dataSql('a.DATA_DUPLICACAO')} data_duplicacao_grid,
		${SQL.proprietarioCodigo()} proprietario_codigo, ${SQL.proprietarioNome()} proprietario_nome, ${SQL.qtdProprietarios()} qtd_proprietarios,
		${SQL.taxaPrincipal()} taxa_principal, ${SQL.taxaMinima()} taxa_minima, ${SQL.taxaMaxima()} taxa_maxima
		${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM contrato_adm a WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);

	const data = linhas.map(({ data_cancelamento_grid: dc, data_duplicacao_grid: dd, ...l }) => ({
		...l,
		codigo: codificar(l.codigo),
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		imovel: Number(l.imovel) || 0,
		imovel_nome: l.imovel_nome || '',
		duracao: Number(l.duracao) || 0,
		valor_aluguel: Number(l.valor_aluguel) || 0,
		proprietario_nome: l.proprietario_nome || '',
		proprietario_codigo: l.proprietario_codigo ? Number(l.proprietario_codigo) : null,
		qtd_proprietarios: Number(l.qtd_proprietarios) || 0,
		taxa_principal: l.taxa_principal === null ? null : Number(l.taxa_principal),
		taxa_minima: l.taxa_minima === null ? null : Number(l.taxa_minima),
		taxa_maxima: l.taxa_maxima === null ? null : Number(l.taxa_maxima),
		data_cancelamento: dc || null,
		data_duplicacao: dd || null,
	}));
	return { total: Number(total) || 0, data };
}

// ---------------------------------------------------------------- validação

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const filial = parseInt(corpo.filial, 10) || 0;
	if (filial <= 0) problemas.push('Informe a empresa (administradora).');
	const imovel = parseInt(corpo.imovel, 10) || 0;
	if (imovel <= 0) problemas.push('Escolha o imóvel.');

	const inicio = dataIso(corpo.vigencia_inicial);
	const fim = dataIso(corpo.vigencia_final);
	if (!inicio) problemas.push('Informe a data inicial da vigência.');
	if (!fim) problemas.push('Informe a data final da vigência.');
	if (inicio && fim && fim < inicio) problemas.push('A data final da vigência deve ser igual ou depois da data inicial.');
	const duracao = numero(corpo.duracao);
	if (!Number.isInteger(duracao) || duracao < 1 || duracao > 99) problemas.push('Duração: informe a quantidade de anos (de 1 a 99).');

	const valor = (campo, rotulo, max) => {
		const n = numero(corpo[campo]);
		if (Number.isNaN(n) || n < 0) { problemas.push(`${rotulo}: informe um número igual ou maior que zero.`); return 0; }
		if (n > max) { problemas.push(`${rotulo}: valor acima do permitido.`); return 0; }
		return arred(n, 2);
	};
	const dados = {
		filial,
		imovel,
		tipo_imovel: 'B',
		vigencia_inicial: inicio,
		vigencia_final: fim,
		duracao: Number.isInteger(duracao) ? duracao : 1,
		ativo: sn(corpo.ativo ?? 'S'),
		aluguel_garantido: sn(corpo.aluguel_garantido),
		valor_aluguel: valor('valor_aluguel', 'Valor do aluguel', 99999999),
		perc_taxa_adm13: valor('perc_taxa_adm13', '% da taxa de administração do 13º', 100),
		item_servico: parseInt(corpo.item_servico, 10) || 0,
		tributacao_municipio_id: parseInt(corpo.tributacao_municipio_id, 10) || 0,
		item_servico_nbs: parseInt(corpo.item_servico_nbs, 10) || 0,
		duplicado_de: codigoReal(corpo.duplicado_de),
	};
	if (dados.tributacao_municipio_id && !dados.item_servico) problemas.push('A tributação do município depende do item da lista de serviços.');

	// Proprietários do repasse
	const lista = Array.isArray(corpo.proprietarios) ? corpo.proprietarios : [];
	const proprietarios = [];
	const vistos = new Set();
	lista.forEach((p, i) => {
		const fornecedor = parseInt(p && p.fornecedor, 10) || 0;
		const quota = numero(p && p.quota);
		const taxa = numero(p && p.taxa_adm);
		const ordem = `Proprietário ${i + 1}${fornecedor ? ` (cód. ${fornecedor})` : ''}`;
		if (fornecedor <= 0) problemas.push(`${ordem}: escolha o fornecedor.`);
		else if (vistos.has(fornecedor)) problemas.push(`${ordem}: está repetido na lista.`);
		vistos.add(fornecedor);
		if (Number.isNaN(quota) || quota <= 0 || quota > 100) problemas.push(`${ordem}: a quota deve ser maior que zero e até 100%.`);
		if (Number.isNaN(taxa) || taxa <= 0 || taxa > 100) problemas.push(`${ordem}: informe a % da taxa de administração (maior que zero e até 100).`);
		proprietarios.push({
			fornecedor, quota: arred(Number(quota) || 0, 2), taxa_adm: arred(Number(taxa) || 0, 2),
			principal: sn(p && p.principal), repassar: p && p.repassar !== undefined ? sn(p.repassar) : 'S',
		});
	});
	if (!proprietarios.length) problemas.push('Inclua ao menos um proprietário na lista de repasse.');
	if (proprietarios.length === 1) proprietarios[0].principal = 'S';
	if (proprietarios.length > 1) {
		const principais = proprietarios.filter((p) => p.principal === 'S').length;
		if (principais !== 1) problemas.push(principais ? 'Marque só um proprietário como principal.' : 'Marque um proprietário como principal.');
	}
	const soma = arred(proprietarios.reduce((t, p) => t + p.quota, 0), 2);
	if (proprietarios.length && Math.abs(soma - 100) > 0.009) {
		problemas.push(`A soma das quotas dos proprietários deve ser 100% (está em ${fmt(soma)}%).`);
	}
	dados.proprietarios = proprietarios;

	// Anexos novos e removidos
	dados.anexos_novos = [];
	(Array.isArray(corpo.anexos_novos) ? corpo.anexos_novos : []).forEach((x, i) => {
		const descricao = String((x && x.descricao) || '').trim();
		const tipo = String((x && x.tipo) || '').trim().toUpperCase();
		const rotulo = `Anexo ${descricao || i + 1}`;
		if (!descricao) problemas.push(`Anexo ${i + 1}: informe a descrição.`);
		else if (descricao.length > 50) problemas.push(`${rotulo}: a descrição tem no máximo 50 caracteres.`);
		if (!TIPOS_ANEXO[tipo]) problemas.push(`${rotulo}: só são aceitos arquivos JPG, JPEG ou PDF.`);
		let conteudo = null;
		try { conteudo = Buffer.from(String((x && x.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64'); } catch (e) { conteudo = null; }
		if (!conteudo || !conteudo.length) problemas.push(`${rotulo}: arquivo vazio ou inválido.`);
		else if (conteudo.length > TAMANHO_MAX_ANEXO) problemas.push(`${rotulo}: o tamanho máximo do arquivo é 1,5 MB.`);
		dados.anexos_novos.push({ descricao, tipo, conteudo });
	});
	dados.anexos_remover = (Array.isArray(corpo.anexos_remover) ? corpo.anexos_remover : []).map((v) => parseInt(v, 10)).filter((v) => v > 0);
	// Duplicação: anexos do contrato de origem que vão junto (códigos)
	dados.anexos_copiar = (Array.isArray(corpo.anexos_copiar) ? corpo.anexos_copiar : []).map((v) => parseInt(v, 10)).filter((v) => v > 0);
	return { dados, problemas };
}

/** Lançamentos do contrato nas ordens de repasse (mvto_contrato_adm). */
async function qtdMovimentos(codigo, transaction) {
	const [m] = await consultar('SELECT COUNT(*) qtd FROM mvto_contrato_adm WHERE LIG_ID_CONTRATO = :codigo', { codigo }, transaction).catch(semTabela([{ qtd: 0 }]));
	return Number(m.qtd) || 0;
}

/** Títulos a pagar em aberto gerados pelas ordens de repasse do contrato (VerificarExisteCT_PAGARpendente). */
async function titulosPendentes(codigo) {
	const [t] = await consultar(`SELECT COUNT(DISTINCT c.CODIGO) qtd, COALESCE(SUM(c.VALOR), 0) valor FROM (
			SELECT DISTINCT b.LIG_CODIGO_CT_PAGAR titulo FROM prenota_servico p
			JOIN contrato_adm_ct_pagar b ON b.LIG_ID_PRENOTA = p.ID
			JOIN mvto_contrato_adm m ON m.LIG_ID_PRENOTA = p.ID AND m.LIG_ID_PROPRIETARIO = p.LIG_ID_PROPRIETARIO AND m.LIG_ID_ORDEM_ADM = p.LIG_ID_ORDEM_ADM
			WHERE m.LIG_ID_CONTRATO = :codigo) x
		JOIN ${filtros.financeiro()}.ct_pagar c ON c.CODIGO = x.titulo WHERE c.VALOR_PAGO = 0`, { codigo }).catch(semTabela([{ qtd: 0, valor: 0 }]));
	return { qtd: Number(t.qtd) || 0, valor: Number(t.valor) || 0 };
}

/** Lançamentos extras do contrato por situação. */
async function contarExtras(codigo) {
	const linhas = await consultar('SELECT SITUACAO situacao, COUNT(*) qtd, COALESCE(SUM(VALOR_EXTRA), 0) valor FROM contrato_adm_extras WHERE LIG_ID_CONTRATO = :codigo GROUP BY SITUACAO',
		{ codigo }).catch(semTabela([]));
	const r = { A: 0, P: 0, F: 0, C: 0 };
	linhas.forEach((l) => { if (r[l.situacao] !== undefined) r[l.situacao] = Number(l.qtd) || 0; });
	return r;
}

/** Valida tudo; devolve { dados, avisos } ou lança ErroContrato('invalido') com a lista completa. */
async function validar(corpo, { antes = null, liberadas = null } = {}) {
	const { dados, problemas } = lerDados(corpo || {});
	const codigoAtual = antes ? codigoReal(antes.codigo) : 0;

	if (dados.filial > 0) {
		const [empresa] = await consultar("SELECT FILIAL filial FROM empresas WHERE FILIAL = :filial AND COALESCE(ATIVO, 'S') <> 'N'", { filial: dados.filial });
		if (!empresa) problemas.push(`A empresa ${dados.filial} não existe ou está inativa.`);
		else if (liberadas && !liberadas.includes(dados.filial)) problemas.push(`A empresa ${dados.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}

	// Imóvel: na alteração de contrato antigo de sub-box, o imóvel continua o mesmo
	if (antes && antes.tipo_imovel === 'S' && dados.imovel === antes.imovel) dados.tipo_imovel = 'S';
	const mesmoImovel = antes && dados.imovel === antes.imovel && dados.tipo_imovel === antes.tipo_imovel;
	if (dados.imovel > 0) {
		const imovel = await dadosImovel(dados.imovel, dados.tipo_imovel);
		if (!imovel) problemas.push(`O imóvel ${dados.imovel} não existe.`);
		else {
			if (imovel.ativo !== 'S' && !mesmoImovel) problemas.push(`O imóvel ${imovel.nome} (cód. ${imovel.codigo}) está inativo.`);
			// Como o desktop: imóvel próprio não precisa de contrato de administração
			if (imovel.tipo_admin === 'P' && !mesmoImovel) problemas.push(`O imóvel ${imovel.nome} (cód. ${imovel.codigo}) é próprio e não precisa de contrato de administração.`);
		}
		if (dados.ativo === 'S') {
			const outro = await contratoAtivoDoImovel(dados.imovel, dados.tipo_imovel, [codigoAtual, dados.duplicado_de]);
			if (outro) {
				const vig = [outro.inicio, outro.fim].filter(Boolean).map((d) => d.split('-').reverse().join('/')).join(' a ');
				problemas.push(`Já existe o contrato de administração ${outro.codigo} ativo para este imóvel${vig ? ` (vigência ${vig})` : ''}.`);
			}
		}
	}

	// Contrato com movimento nas ordens de repasse não troca de imóvel nem de empresa
	if (antes && (!mesmoImovel || dados.filial !== antes.filial)) {
		const movimentos = await qtdMovimentos(codigoAtual);
		if (movimentos) problemas.push(`O contrato tem ${movimentos.toLocaleString('pt-BR')} lançamento(s) nas ordens de repasse: o imóvel e a empresa não podem ser trocados.`);
	}

	const codigos = dados.proprietarios.map((p) => p.fornecedor).filter((c) => c > 0);
	if (codigos.length) {
		const existentes = new Set((await consultar(`SELECT CODIGO c FROM ${filtros.publico()}.cad_forn WHERE CODIGO IN (:codigos)`, { codigos })).map((l) => Number(l.c)));
		codigos.filter((c) => !existentes.has(c)).forEach((c) => problemas.push(`O fornecedor ${c} não existe no cadastro de fornecedores.`));
	}

	// Nota de serviço
	if (dados.item_servico) {
		const [i] = await consultar(`SELECT CODIGO FROM ${filtros.publico()}.lista_servicos WHERE CODIGO = :c`, { c: dados.item_servico }).catch(semTabela([{}]));
		if (!i) problemas.push(`O item ${dados.item_servico} da lista de serviços não existe.`);
	}
	if (dados.tributacao_municipio_id) {
		const [t] = await consultar('SELECT CODIGO_SERVICO_ID item FROM tributacao_municipio WHERE ID = :c', { c: dados.tributacao_municipio_id }).catch(semTabela([{ item: dados.item_servico }]));
		if (!t) problemas.push(`A tributação do município ${dados.tributacao_municipio_id} não existe.`);
		else if (Number(t.item) !== dados.item_servico) problemas.push('A tributação do município não pertence ao item da lista de serviços escolhido.');
	}
	if (dados.item_servico_nbs) {
		const [n] = await consultar(`SELECT ID FROM ${filtros.publico()}.lista_servicos_nbs WHERE ID = :c`, { c: dados.item_servico_nbs }).catch(semTabela([{}]));
		if (!n) problemas.push(`O item NBS ${dados.item_servico_nbs} não existe.`);
	}

	// Duplicação: o de origem precisa existir, não estar cancelado nem já duplicado
	let origem = null;
	if (!antes && dados.duplicado_de) {
		origem = await ler(dados.duplicado_de, liberadas);
		if (!origem) problemas.push(`O contrato de origem ${dados.duplicado_de} não foi encontrado.`);
		else if (origem.data_duplicacao) problemas.push(`O contrato ${origem.codigo} já foi duplicado em ${origem.data_duplicacao.split('-').reverse().join('/')}.`);
		else if (origem.data_cancelamento) problemas.push(`O contrato ${origem.codigo} está cancelado e não pode ser duplicado.`);
		else {
			const existentes = new Set(origem.anexos.map((x) => x.id));
			dados.anexos_copiar = dados.anexos_copiar.filter((id) => existentes.has(id));
		}
	} else {
		dados.anexos_copiar = [];
	}

	if (antes) {
		const existentes = new Set(antes.anexos.map((x) => x.id));
		dados.anexos_remover = dados.anexos_remover.filter((id) => existentes.has(id));
	} else {
		dados.anexos_remover = [];
	}

	if (problemas.length) throw new ErroContrato('invalido', problemas.join(' '), { erros: problemas });

	const avisos = [];
	if (antes) {
		const titulos = await titulosPendentes(codigoAtual);
		if (titulos.qtd) avisos.push(`O contrato tem ${titulos.qtd} título(s) a pagar em aberto gerados pelas ordens de repasse (${fmt(titulos.valor)}). Confira no Financeiro.`);
	}
	return { dados, avisos, origem };
}

// ---------------------------------------------------------------- gravação

async function gravarRepasse(codigo, proprietarios, transaction) {
	const atuais = await consultar('SELECT ID_CONTROLE controle, LIG_ID_PROPRIETARIO fornecedor FROM contrato_adm_repasse WHERE LIG_ID_CONTRATO = :codigo', { codigo }, transaction);
	const porFornecedor = new Map(atuais.map((x) => [Number(x.fornecedor), Number(x.controle)]));
	const ficam = new Set(proprietarios.map((p) => p.fornecedor));
	const remover = atuais.filter((x) => !ficam.has(Number(x.fornecedor))).map((x) => Number(x.controle));
	if (remover.length) await executar('DELETE FROM contrato_adm_repasse WHERE ID_CONTROLE IN (:remover)', { remover }, transaction);
	for (const p of proprietarios) {
		const valores = { codigo, fornecedor: p.fornecedor, quota: p.quota, taxa: p.taxa_adm, principal: p.principal === 'S' ? 'True' : 'False', repassar: p.repassar, hoje: hoje() };
		const controle = porFornecedor.get(p.fornecedor);
		if (controle) {
			await executar(`UPDATE contrato_adm_repasse SET QUOTA = :quota, PERC_TAXA_ADM = :taxa, PRINCIPAL = :principal, REPASSAR = :repassar, DATA_ALTERACAO = :hoje
				WHERE ID_CONTROLE = :controle`, { ...valores, controle }, transaction);
		} else {
			await executar(`INSERT INTO contrato_adm_repasse (LIG_ID_CONTRATO, LIG_ID_PROPRIETARIO, QUOTA, PRINCIPAL, REPASSAR, PERC_TAXA_ADM, DATA_CADASTRO, DATA_ALTERACAO)
				VALUES (:codigo, :fornecedor, :quota, :principal, :repassar, :taxa, :hoje, :hoje)`, valores, transaction);
		}
	}
}

async function gravarAnexos(codigo, dados, transaction) {
	if (dados.anexos_remover.length) {
		await executar('DELETE FROM anexos_contrato_adm WHERE LIG_ID_CONTRATO = :codigo AND ID_ANEXO IN (:ids)', { codigo, ids: dados.anexos_remover }, transaction);
	}
	for (const x of dados.anexos_novos) {
		await executar(`INSERT INTO anexos_contrato_adm (LIG_ID_CONTRATO, DESCRICAO, TIPO_ARQUIVO, BLOB_ANEXO, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:codigo, :descricao, :tipo, :conteudo, :hoje, :hoje)`, { codigo, descricao: x.descricao, tipo: x.tipo, conteudo: x.conteudo, hoje: hoje() }, transaction);
	}
	// Duplicação: copia os anexos escolhidos do contrato de origem (como DadosParaDuplicar do desktop)
	if (dados.anexos_copiar.length && dados.duplicado_de) {
		await executar(`INSERT INTO anexos_contrato_adm (LIG_ID_CONTRATO, DESCRICAO, TIPO_ARQUIVO, BLOB_ANEXO, DATA_CADASTRO, DATA_ALTERACAO)
			SELECT :codigo, DESCRICAO, TIPO_ARQUIVO, BLOB_ANEXO, :hoje, :hoje FROM anexos_contrato_adm WHERE LIG_ID_CONTRATO = :origem AND ID_ANEXO IN (:ids)`,
		{ codigo, origem: dados.duplicado_de, ids: dados.anexos_copiar, hoje: hoje() }, transaction);
	}
}

/** Registro em contrato_adm_auditoria (histórico do contrato no desktop). */
async function registrarAuditoria(codigo, usuario, mensagem, transaction) {
	await executar(`INSERT INTO contrato_adm_auditoria (LIG_ID_CONTRATO, LIG_ID_USUARIO, TIPO_REGISTRO, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
		VALUES (:codigo, :usuario, 'A', :mensagem, :hoje, :hora)`, { codigo, usuario: Number(usuario) || 0, mensagem, hoje: hoje(), hora: agoraHora() }, transaction)
		.catch(semTabela(null));
}

const campos = (d) => ({
	filial: d.filial, imovel: d.imovel, tipo: d.tipo_imovel, inicio: d.vigencia_inicial, fim: d.vigencia_final, duracao: d.duracao,
	ativo: d.ativo === 'S' ? 'True' : 'False', garantido: d.aluguel_garantido, valor: d.valor_aluguel, taxa13: d.perc_taxa_adm13,
	item: d.item_servico, tributacao: d.tributacao_municipio_id, nbs: d.item_servico_nbs, hoje: hoje(),
});

/** Inclui o contrato (ou a duplicação de outro). Devolve { contrato, avisos, origem }. */
async function incluir(corpo, { liberadas = null, usuario = 0 } = {}) {
	const { dados, avisos, origem } = await validar(corpo, { liberadas });
	const codigo = await principal.transaction(async (transaction) => {
		const [id] = await principal.query(`INSERT INTO contrato_adm (LIG_ID_FILIAL, LIG_ID_IMOVEL, TIPO_IMOVEL, DATA_VIGENCIA_INICIAL, DATA_VIGENCIA_FINAL,
			DURACAO_CONTRATO, ATIVO, ALUGUEL_GARANTIDO, VALOR_ALUGUEL, PERC_TAXA_ADM13, DISTRIBUIR_REPASSE, AGRUPAR_BOLETO,
			ITEM_SERVICO, TRIBUTACAO_MUNICIPIO_ID, ITEM_SERVICO_NBS, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:filial, :imovel, :tipo, :inicio, :fim, :duracao, :ativo, :garantido, :valor, :taxa13, :distribuir, :agrupar, :item, :tributacao, :nbs, :hoje, :hoje)`, {
			// Como o desktop: contrato novo distribui o repasse; na duplicação, valem os do contrato de origem
			replacements: { ...campos(dados), distribuir: origem ? origem.distribuir_repasse : 'S', agrupar: origem ? origem.agrupar_boleto : 'N' },
			type: QueryTypes.INSERT, transaction,
		});
		const novo = Number(id) || 0;
		await gravarRepasse(novo, dados.proprietarios, transaction);
		await gravarAnexos(novo, dados, transaction);
		if (origem) {
			await executar('UPDATE contrato_adm SET DATA_DUPLICACAO = :hoje WHERE ID_CONTRATO = :origem', { hoje: hoje(), origem: dados.duplicado_de }, transaction);
			await registrarAuditoria(dados.duplicado_de, usuario, `Contrato duplicado no contrato ${novo} (MaestriaTech).`, transaction);
		}
		return novo;
	});
	return { contrato: await lerOuFalhar(codigo), avisos, origem };
}

/** Devolve { antes, depois, avisos }. */
async function alterar(id, corpo, { liberadas = null } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, liberadas);
	const { dados, avisos } = await validar({ ...corpo, duplicado_de: 0 }, { antes, liberadas });
	await principal.transaction(async (transaction) => {
		await executar(`UPDATE contrato_adm SET LIG_ID_FILIAL = :filial, LIG_ID_IMOVEL = :imovel, TIPO_IMOVEL = :tipo, DATA_VIGENCIA_INICIAL = :inicio,
			DATA_VIGENCIA_FINAL = :fim, DURACAO_CONTRATO = :duracao, ATIVO = :ativo, ALUGUEL_GARANTIDO = :garantido, VALOR_ALUGUEL = :valor,
			PERC_TAXA_ADM13 = :taxa13, ITEM_SERVICO = :item, TRIBUTACAO_MUNICIPIO_ID = :tributacao, ITEM_SERVICO_NBS = :nbs, DATA_ALTERACAO = :hoje,
			DATA_CADASTRO = IF(DATA_CADASTRO > '1900-01-01', DATA_CADASTRO, :hoje)
			WHERE ID_CONTRATO = :codigo`, { ...campos(dados), codigo }, transaction);
		await gravarRepasse(codigo, dados.proprietarios, transaction);
		await gravarAnexos(codigo, dados, transaction);
	});
	return { antes, depois: await lerOuFalhar(codigo), avisos };
}

// ---------------------------------------------------------------- cancelamento, taxa e exclusão

/** O que o usuário precisa saber antes de cancelar (como os avisos do desktop): locação ativa, extras e títulos. */
async function pendencias(id, liberadas = null) {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, liberadas);
	const [extras, titulos] = await Promise.all([contarExtras(codigo), titulosPendentes(codigo)]);
	return {
		codigo: r.codigo, imovel_nome: r.imovel_nome, situacao: r.situacao, data_cancelamento: r.data_cancelamento,
		locacao: r.locacao, extras_abertos: extras.A + extras.P, titulos_pendentes: titulos,
	};
}

/** Cancela o contrato (u_cancelarContratoAdm.pas). Devolve { antes, depois }. */
async function cancelar(id, motivo, { liberadas = null, usuario = 0 } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, liberadas);
	const texto = String(motivo || '').trim();
	if (!texto) throw new ErroContrato('invalido', 'Informe o motivo do cancelamento.', { erros: ['Informe o motivo do cancelamento.'] });
	if (texto.length > 2000) throw new ErroContrato('invalido', 'O motivo tem no máximo 2.000 caracteres.', { erros: ['O motivo tem no máximo 2.000 caracteres.'] });
	if (antes.data_cancelamento) {
		throw new ErroContrato('invalido', `O contrato ${antes.codigo} já foi cancelado em ${antes.data_cancelamento.split('-').reverse().join('/')}.`);
	}
	await principal.transaction(async (transaction) => {
		await executar("UPDATE contrato_adm_extras SET SITUACAO = 'C', DATA_ALTERACAO = :hoje WHERE LIG_ID_CONTRATO = :codigo AND SITUACAO <> 'F'", { codigo, hoje: hoje() }, transaction);
		await registrarAuditoria(codigo, usuario, `Cancelamento Contrato de Administração. Motivo: ${texto}`, transaction);
		await executar("UPDATE contrato_adm SET DATA_CANCELAMENTO = :hoje, ATIVO = 'False', DATA_ALTERACAO = :hoje WHERE ID_CONTRATO = :codigo", { codigo, hoje: hoje() }, transaction);
	});
	return { antes, depois: await lerOuFalhar(codigo) };
}

/** Altera (ou zera) a taxa de administração de um proprietário do contrato. Devolve { antes, depois, proprietario }. */
async function alterarTaxa(id, corpo, { liberadas = null } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, liberadas);
	const fornecedor = parseInt(corpo && corpo.fornecedor, 10) || 0;
	const taxa = numero(corpo && corpo.taxa_adm);
	const proprietario = antes.proprietarios.find((p) => p.fornecedor === fornecedor);
	const problemas = [];
	if (!proprietario) problemas.push(`O fornecedor ${fornecedor} não está na lista de repasse do contrato.`);
	if (Number.isNaN(taxa) || taxa < 0 || taxa > 100) problemas.push('Informe uma taxa entre 0 e 100%.');
	if (problemas.length) throw new ErroContrato('invalido', problemas.join(' '), { erros: problemas });
	if (Math.abs(proprietario.taxa_adm - taxa) < 0.001) throw new ErroContrato('invalido', `A taxa de ${proprietario.nome} já é ${fmt(taxa)}%.`);
	await executar('UPDATE contrato_adm_repasse SET PERC_TAXA_ADM = :taxa, DATA_ALTERACAO = :hoje WHERE LIG_ID_CONTRATO = :codigo AND LIG_ID_PROPRIETARIO = :fornecedor',
		{ taxa: arred(taxa, 2), hoje: hoje(), codigo, fornecedor });
	return { antes, depois: await lerOuFalhar(codigo), proprietario };
}

/** Movimento de cada contrato: Map código → ['3 lançamento(s) nas ordens de repasse', ...]. */
async function usos(codigos) {
	const porCodigo = new Map();
	const somar = (codigo, texto) => porCodigo.set(Number(codigo), [...(porCodigo.get(Number(codigo)) || []), texto]);
	const movimentos = await consultar('SELECT LIG_ID_CONTRATO codigo, COUNT(*) qtd FROM mvto_contrato_adm WHERE LIG_ID_CONTRATO IN (:codigos) GROUP BY LIG_ID_CONTRATO', { codigos })
		.catch(semTabela([]));
	movimentos.forEach((l) => somar(l.codigo, `${Number(l.qtd).toLocaleString('pt-BR')} lançamento(s) nas ordens de repasse`));
	const extras = await consultar("SELECT LIG_ID_CONTRATO codigo, COUNT(*) qtd FROM contrato_adm_extras WHERE LIG_ID_CONTRATO IN (:codigos) AND SITUACAO = 'F' GROUP BY LIG_ID_CONTRATO", { codigos })
		.catch(semTabela([]));
	extras.forEach((l) => somar(l.codigo, `${Number(l.qtd).toLocaleString('pt-BR')} lançamento(s) extra(s) faturado(s)`));
	return porCodigo;
}

const descrever = (r) => `imóvel ${r.imovel_nome || r.imovel} (contrato ${r.codigo}, empresa ${r.filial})`;

/** Exclui os contratos informados, tudo ou nada (409 com os que têm movimento). Devolve os registros excluídos. */
async function excluir(ids, { liberadas = null, usuario = 0 } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroContrato('invalido', 'Informe os contratos a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c, liberadas)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroContrato('nao_encontrado', `Contrato(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, nome: `Contrato ${r.codigo} - ${r.imovel_nome || `imóvel ${r.imovel}`}`, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroContrato('em_uso', `Nenhum contrato foi excluído. Com movimento: ${lista}. Desmarque esses contratos e exclua os demais, ou cancele-os.`, { bloqueados });
	}

	await principal.transaction(async (transaction) => {
		for (const codigo of codigos) await registrarAuditoria(codigo, usuario, 'Exclusão do Contrato de Administração (MaestriaTech).', transaction);
		await executar('DELETE FROM contrato_adm_repasse WHERE LIG_ID_CONTRATO IN (:codigos)', { codigos }, transaction);
		await executar('DELETE FROM contrato_adm_extras WHERE LIG_ID_CONTRATO IN (:codigos)', { codigos }, transaction).catch(semTabela(null));
		await executar('DELETE FROM anexos_contrato_adm WHERE LIG_ID_CONTRATO IN (:codigos)', { codigos }, transaction).catch(semTabela(null));
		await executar('DELETE FROM contrato_adm WHERE ID_CONTRATO IN (:codigos)', { codigos }, transaction);
	});
	return registros;
}

// ---------------------------------------------------------------- consultas auxiliares

/** Conteúdo de um anexo (para abrir/baixar). */
async function anexo(id, anexoId, liberadas = null) {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, liberadas);
	const [x] = await consultar('SELECT DESCRICAO descricao, UPPER(TIPO_ARQUIVO) tipo, BLOB_ANEXO conteudo FROM anexos_contrato_adm WHERE ID_ANEXO = :anexo AND LIG_ID_CONTRATO = :codigo',
		{ anexo: parseInt(anexoId, 10) || 0, codigo });
	if (!x || !x.conteudo) throw new ErroContrato('nao_encontrado', 'Anexo não encontrado.');
	return { descricao: x.descricao || 'anexo', tipo: x.tipo || '', mime: TIPOS_ANEXO[x.tipo] || 'application/octet-stream', conteudo: x.conteudo };
}

/** Lançamentos extras do contrato (aba Extras da consulta do desktop). */
async function extras(id, liberadas = null) {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, liberadas);
	const linhas = await consultar(`SELECT x.ID_CONTROLE codigo, ${dataSql('x.DATA_REFER')} referencia, x.LIG_ID_SERVICO servico, TRIM(s.APLICACAO) servico_nome,
		x.VALOR_EXTRA valor, x.DEB_CRE deb_cre, x.OBSERVACAO observacao, x.SITUACAO situacao, x.LIG_ID_PROPRIETARIO proprietario, TRIM(f.RAZAO_SOCIAL) proprietario_nome
		FROM contrato_adm_extras x LEFT JOIN ${filtros.publico()}.cad_serv s ON s.CODIGO = x.LIG_ID_SERVICO
		LEFT JOIN ${filtros.publico()}.cad_forn f ON f.CODIGO = x.LIG_ID_PROPRIETARIO
		WHERE x.LIG_ID_CONTRATO = :codigo ORDER BY x.DATA_REFER DESC, x.ID_CONTROLE DESC`, { codigo }).catch(semTabela([]));
	return linhas.map((l) => ({
		...l, valor: Number(l.valor) || 0, servico_nome: l.servico_nome || '', observacao: l.observacao || '', proprietario_nome: l.proprietario_nome || '',
		situacao_nome: SITUACOES_EXTRA[l.situacao] || l.situacao, deb_cre: l.deb_cre === 'C' ? 'C' : 'D',
	}));
}

/** Registros do contrato (contrato_adm_auditoria: cancelamento, duplicação, observações do desktop). */
async function registros(id, liberadas = null) {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, liberadas);
	const linhas = await consultar(`SELECT x.ID_AUDITORIA codigo, ${dataSql('x.DATA_REGISTRO')} data, TIME_FORMAT(x.HORA_REGISTRO, '%H:%i') hora,
		IF(x.TIPO_REGISTRO = 'M', 'Manual', 'Automático') tipo, x.MENSAGEM mensagem, x.LIG_ID_USUARIO usuario, TRIM(v.APELIDO) usuario_nome
		FROM contrato_adm_auditoria x LEFT JOIN ${filtros.publico()}.cad_vend v ON v.CODIGO = x.LIG_ID_USUARIO
		WHERE x.LIG_ID_CONTRATO = :codigo ORDER BY x.DATA_REGISTRO DESC, x.HORA_REGISTRO DESC, x.ID_AUDITORIA DESC`, { codigo }).catch(semTabela([]));
	return linhas.map((l) => ({ ...l, mensagem: l.mensagem || '', usuario_nome: l.usuario_nome || '' }));
}

/**
 * Dados do imóvel escolhido no formulário: identificação, tipo de administração, proprietários do imóvel (para
 * preencher o repasse), locação ativa (valor e vigência sugeridos), contrato ativo existente e o aluguel garantido do
 * último contrato do imóvel (DadosLocacao e LocalizaContratoAdm do desktop).
 */
async function dadosDoImovel(imovelId, { contratoAtual = 0, duplicadoDe = 0 } = {}) {
	const codigo = parseInt(imovelId, 10) || 0;
	const imovel = await dadosImovel(codigo, 'B');
	if (!imovel) throw new ErroContrato('nao_encontrado', `Imóvel ${codigo} não encontrado.`);
	const [socios, locacao, outro, [ultimo]] = await Promise.all([
		consultar(`SELECT s.LIG_CODIGO_SOCIO fornecedor, TRIM(f.RAZAO_SOCIAL) nome, TRIM(f.NOME_FANTASIA) fantasia, f.CNPJ cnpj, s.QUOTA_SOCIO quota,
			IF(s.PRINCIPAL = 'True', 'S', 'N') principal FROM box_socios s LEFT JOIN ${filtros.publico()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO
			WHERE s.LIG_ID_BOX = :codigo ORDER BY s.PRINCIPAL = 'True' DESC, s.QUOTA_SOCIO DESC, s.ID_CONTROLE`, { codigo }),
		locacaoAtiva(codigo, 'B'),
		contratoAtivoDoImovel(codigo, 'B', [codigoReal(contratoAtual), codigoReal(duplicadoDe)]),
		consultar("SELECT IF(ALUGUEL_GARANTIDO = 'S', 'S', 'N') garantido FROM contrato_adm WHERE LIG_ID_IMOVEL = :codigo AND TIPO_IMOVEL = 'B' ORDER BY ID_CONTRATO DESC LIMIT 1", { codigo }),
	]);
	return {
		...imovel,
		proprietarios: socios.map((s) => ({ fornecedor: Number(s.fornecedor) || 0, nome: s.nome || '', fantasia: s.fantasia || '', cnpj: s.cnpj || '', quota: Number(s.quota) || 0, principal: s.principal })),
		locacao,
		contrato_ativo: outro,
		aluguel_garantido_ultimo: ultimo ? ultimo.garantido : null,
	};
}

/** Resumo para a prévia da listagem. permissoes: { locacao } (true = pode ver). */
async function resumo(id, liberadas, permissoes) {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, liberadas);
	const [extrasPorSituacao, movimentos, titulos, [ultimoMvto]] = await Promise.all([
		contarExtras(codigo),
		qtdMovimentos(codigo),
		titulosPendentes(codigo),
		consultar(`SELECT EXERCICIO exercicio, COMPETENCIA competencia FROM mvto_contrato_adm WHERE LIG_ID_CONTRATO = :codigo
			ORDER BY EXERCICIO DESC, COMPETENCIA DESC LIMIT 1`, { codigo }).catch(semTabela([])),
	]);
	const { anexos, ...resto } = r;
	return {
		...resto,
		qtd_anexos: anexos.length,
		locacao: permissoes.locacao ? { atual: r.locacao } : { bloqueado: true },
		extras: extrasPorSituacao,
		movimento: { qtd: movimentos, ultima: ultimoMvto ? `${String(ultimoMvto.competencia).padStart(2, '0')}/${ultimoMvto.exercicio}` : null },
		titulos_pendentes: titulos,
	};
}

/** Opções do formulário: empresas liberadas e a empresa sugerida (a do login, como o desktop com EXIGIR_EMPRESA). */
async function opcoes(empresas, filialDoLogin) {
	const padrao = empresas.some((e) => e.filial === Number(filialDoLogin)) ? Number(filialDoLogin) : (empresas[0] ? empresas[0].filial : null);
	// Aluguel garantido do contrato novo: o do último contrato cadastrado (FormShow do desktop)
	const [ultimo] = await consultar("SELECT IF(ALUGUEL_GARANTIDO = 'S', 'S', 'N') garantido FROM contrato_adm ORDER BY ID_CONTRATO DESC LIMIT 1");
	return { empresas, padrao, aluguel_garantido: ultimo ? ultimo.garantido : 'N' };
}

/** Busca na lista NBS (código ou palavras da descrição), para a nota de serviço do contrato. */
async function buscarNbs(q) {
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 100);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const valores = { limite, offset };
	const termos = String(q.texto || q.search || '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
	const condicoes = termos.map((p, i) => {
		valores[`p${i}`] = `%${p}%`;
		valores[`n${i}`] = /^\d+$/.test(p) ? Number(p) : -1;
		return `(n.CODIGO_SERVICO_NBS LIKE :p${i} OR n.DESCRICAO LIKE :p${i} OR n.ID = :n${i})`;
	});
	const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
	const tabela = `${filtros.publico()}.lista_servicos_nbs n`;
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${tabela} ${where}`, valores).catch(semTabela([{ total: 0 }]));
	const data = await consultar(`SELECT n.ID codigo, TRIM(n.CODIGO_SERVICO_NBS) codigo_nbs, n.DESCRICAO descricao FROM ${tabela} ${where}
		ORDER BY n.CODIGO_SERVICO_NBS, n.ID LIMIT :limite OFFSET :offset`, valores).catch(semTabela([]));
	return { total: Number(total) || 0, data };
}

/**
 * Dados dos documentos do contrato em PDF (relatorioContratoAdministracao.fr3 e relatorioProcuracaoProprietario.fr3):
 * contrato, empresa administradora com o representante (cad_clie de empresas.ID_REPRESENTANTE) e os proprietários
 * com endereço e documentos (no contrato, só os que recebem repasse, como o desktop).
 */
async function documento(id, liberadas = null) {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, liberadas);
	const colunasEmpresa = `E.FILIAL filial, TRIM(E.RAZAO_SOCIAL) razao_social, E.CNPJ cnpj, TRIM(E.ENDERECO) endereco, TRIM(E.NUMERO) numero, TRIM(E.BAIRRO) bairro,
		TRIM(E.COMPLEMENTO) complemento, TRIM(E.CIDADE) cidade, TRIM(E.ESTADO) estado, E.CEP cep`;
	let [empresa] = await consultar(`SELECT ${colunasEmpresa}, TRIM(C.NOME) representante, C.CPF representante_cpf, C.RG representante_rg,
		TRIM(C.CIDADE) representante_cidade, TRIM(C.ESTADO) representante_estado
		FROM empresas E LEFT JOIN ${filtros.publico()}.cad_clie C ON C.CODIGO = E.ID_REPRESENTANTE WHERE E.FILIAL = :filial`, { filial: r.filial })
		.catch((e) => (ausente(e) ? consultar(`SELECT ${colunasEmpresa} FROM empresas E WHERE E.FILIAL = :filial`, { filial: r.filial }) : Promise.reject(e)));
	empresa = empresa || {};
	const proprietarios = await consultar(`SELECT r.LIG_ID_PROPRIETARIO fornecedor, TRIM(f.RAZAO_SOCIAL) nome, TRIM(f.NOME_FANTASIA) fantasia, TRIM(f.ENDERECO) endereco,
		TRIM(f.NUMERO) numero, TRIM(f.BAIRRO) bairro, CONCAT_WS('-', TRIM(f.CIDADE), TRIM(f.ESTADO)) cidade_uf, f.CEP cep, f.CNPJ cnpj, TRIM(f.INSCRICAO) rg,
		r.QUOTA quota, r.PERC_TAXA_ADM taxa_adm, IF(r.PRINCIPAL = 'True', 'S', 'N') principal, IF(r.REPASSAR = 'N', 'N', 'S') repassar
		FROM contrato_adm_repasse r LEFT JOIN ${filtros.publico()}.cad_forn f ON f.CODIGO = r.LIG_ID_PROPRIETARIO
		WHERE r.LIG_ID_CONTRATO = :codigo ORDER BY f.RAZAO_SOCIAL`, { codigo });
	const limpar = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === null || v === undefined ? '' : v]));
	const { anexos, ...contrato } = r;
	return {
		contrato: { ...contrato, qtd_anexos: anexos.length },
		empresa: limpar(empresa),
		proprietarios: proprietarios.map((p) => limpar({ ...p, quota: Number(p.quota) || 0, taxa_adm: Number(p.taxa_adm) || 0 })),
	};
}

module.exports = {
	ErroContrato, TIPOS_ANEXO, SITUACOES_EXTRA, ler: lerOuFalhar, listar, lerDados, validar, incluir, alterar, cancelar, pendencias, alterarTaxa,
	usos, excluir, anexo, extras, registros, dadosDoImovel, resumo, opcoes, buscarNbs, documento, descrever,
};
