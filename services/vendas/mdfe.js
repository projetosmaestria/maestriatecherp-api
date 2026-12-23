const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/vendas/mdfe_filtros');
const t = require('./mdfe_tabelas');
const { UNIDADES_PESO } = require('./mdfe_cadastro/tabelas');
const pagamento = require('./mdfe_cadastro/pagamento');
const pagamentoFrete = require('./mdfe_cadastro/pagamento_frete');
const sysnfMdfe = require('../fiscal/sysnf/mdfe');

/*
 * Consulta de MDF-e (SAX desktop: _Shared/uConsMDFe.pas, "Gerenciador de Documentos Fiscais - (MDF-e)"),
 * sem HTTP. Lista, detalha, entrega o XML guardado e exclui MDF-e que nunca chegou à SEFAZ.
 *
 * Diferente do desktop (correções):
 *   - a busca por número/chave respeita os demais filtros (no desktop ela entrava com OR logo depois do WHERE
 *     e anulava empresa, período, série e situação);
 *   - só se exclui MDF-e não transmitido ou rejeitado e sem protocolo (o desktop só barrava o autorizado e
 *     deixava excluir encerrado, cancelado, transmitido e denegado, com protocolo na SEFAZ);
 *   - listar não altera nada (o desktop tentava cancelar os denegados a cada atualização da lista).
 * Transmitir, consultar na SEFAZ e o DAMDFE são pelo SysNF (services/fiscal/sysnf/mdfe.js), assim como encerrar e cancelar
 * (mdfe_eventos.js). Recuperar o XML continua no SAX desktop.
 */

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'nao_permitido' | 'sem_xml' | 'sem_acesso' | 'sem_tabela'. */
class ErroMdfe extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o MDF-e. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const PUBLICO = () => bancoEmpresa.banco('publico');
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];
// Tabelas filhas apagadas junto na exclusão (como o desktop) e a do XML guardado
const FILHAS = [
	{ tabela: 'cad_mdfe_condutor', coluna: 'codigo_mdfe' },
	{ tabela: 'cad_mdfe_ciot', coluna: 'codigo_mdfe' },
	{ tabela: 'cad_mdfe_xml', coluna: 'codigo_mdfe' },
	{ tabela: 'cad_mdfe_trajeto', coluna: 'codigo_mdfe' },
	{ tabela: 'cad_mdfe_mun_descarga', coluna: 'CODIGO_MDFE' },
	{ tabela: 'mdfe_seguros', coluna: 'CODIGO_MDFE' },
	{ tabela: 'xml_mdfe', coluna: 'FATUR' },
	// Componentes e parcelas saem pela chave estrangeira
	{ tabela: 'mdfe_pagamento', coluna: 'CODIGO_MDFE' },
];
const ORDENACOES = {
	codigo: 'm.codigo', numero: 'm.numero_mdfe', empresa: 'm.filial', data_emissao: 'm.data_emissao', situacao: 'm.situacao_mdfe',
	placa: 'm.veiculo_placa', peso_bruto: 'm.total_peso_bruto',
};

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const comBancos = (sql) => sql.split('{PUBLICO}').join(PUBLICO());
// CEP sem dígitos é a máscara vazia do desktop ("-")
const cep = (v) => (/\d/.test(v || '') ? String(v).trim() : '');
// Data AAAA-MM-DD válida (o desktop grava 0000-00-00 para "sem data"); qualquer outra coisa vira ''
const dataIso = (v) => {
	const texto = v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString()) : String(v || '');
	const data = texto.slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(data) && data > '1900-01-01' && !Number.isNaN(Date.parse(data)) ? data : '';
};
const opcional = (promessa) => promessa.catch((erro) => {
	if (TABELA_AUSENTE.includes(codigoDoErro(erro))) return [];
	throw erro;
});

// A tabela é lida uma vez por empresa (bancos muito antigos não a têm)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function exigirTabela() {
	const cache = estruturaCache();
	if (cache.existe === undefined) cache.existe = (await consultar("SHOW TABLES LIKE 'cad_mdfe'")).length > 0;
	if (!cache.existe) throw new ErroMdfe('sem_tabela', SEM_TABELA);
}

/** Opções dos filtros rápidos: séries de MDF-e (modelo 58) e transações das empresas do usuário. */
async function opcoesDaTela(condicaoFiliais) {
	await exigirTabela();
	const [series, transacoes] = await Promise.all([
		consultar(`SELECT s.CODIGO valor, CONCAT(LPAD(s.FILIAL, 3, '0'), ' / ', TRIM(s.NOME), ' - série ', TRIM(s.SERIE)) texto
			FROM series s WHERE s.MOD_SINTEGRA = '58'${condicaoFiliais('s.FILIAL')} ORDER BY s.FILIAL, s.NOME`),
		consultar(`SELECT CONCAT(tr.FILIAL, '-', tr.CODIGO) valor, CONCAT(LPAD(tr.FILIAL, 3, '0'), ' / ', tr.CODIGO, ' - ', TRIM(tr.NOME)) texto
			FROM transacoes tr WHERE EXISTS (SELECT 1 FROM cad_mdfe m WHERE m.filial = tr.FILIAL AND m.transacao = tr.CODIGO)${condicaoFiliais('tr.FILIAL')}
			ORDER BY tr.FILIAL, tr.CODIGO`),
	]);
	return { series, transacoes, situacoes: t.opcoes(t.SITUACOES) };
}

/** Condições da listagem a partir dos filtros rápidos (todas com parâmetro; nada da tela vira SQL). */
function condicoesRapidas(q) {
	const condicoes = [];
	const repl = {};
	if (Number(q.filial) > 0) {
		condicoes.push('m.filial = :filial');
		repl.filial = Number(q.filial);
	}
	if (dataIso(q.data_inicial)) {
		condicoes.push('m.data_emissao >= :data_inicial');
		repl.data_inicial = dataIso(q.data_inicial);
	}
	if (dataIso(q.data_final)) {
		condicoes.push('m.data_emissao <= :data_final');
		repl.data_final = dataIso(q.data_final);
	}
	const transacao = /^(\d+)-(\d+)$/.exec(String(q.transacao || ''));
	if (transacao) {
		condicoes.push('m.filial = :transacao_filial AND m.transacao = :transacao');
		repl.transacao_filial = Number(transacao[1]);
		repl.transacao = Number(transacao[2]);
	}
	if (Number(q.serie) > 0) {
		condicoes.push('m.serie = :serie');
		repl.serie = Number(q.serie);
	}
	if (['S', 'N'].includes(q.cancelada)) {
		condicoes.push('m.CANCELADA = :cancelada');
		repl.cancelada = q.cancelada;
	}
	const situacoes = String(q.situacoes || '').split(',').filter((s) => t.SITUACOES[s]);
	if (situacoes.length) {
		condicoes.push('m.situacao_mdfe IN (:situacoes)');
		repl.situacoes = situacoes;
	}
	// Busca, sempre junto com os demais filtros: só números até 9 dígitos = número do MDF-e; 10 ou mais = parte
	// da chave de acesso (com ou sem máscara); com letras = placa do veículo ou do reboque (com ou sem hífen)
	const texto = String(q.texto || '').trim();
	const semMascara = texto.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
	if (/^\d{1,9}$/.test(semMascara)) {
		condicoes.push('m.numero_mdfe = :numero');
		repl.numero = Number(semMascara);
	} else if (/^\d{10,44}$/.test(semMascara)) {
		condicoes.push('m.chave_mdfe LIKE :chave');
		repl.chave = `%${semMascara}%`;
	} else if (semMascara) {
		condicoes.push("(REPLACE(m.veiculo_placa, '-', '') LIKE :placa OR REPLACE(m.reboque_placa, '-', '') LIKE :placa)");
		repl.placa = `%${semMascara}%`;
	}
	return { condicoes, repl };
}

/**
 * Listagem: filtros rápidos, filtro avançado, colunas escolhidas, ordem e página.
 * `condicaoFiliais`: trecho SQL das empresas que o usuário pode ver (aplicado a m.filial).
 */
async function listar(q, { permitido, condicaoFiliais = '' }) {
	await exigirTabela();
	const { condicoes, repl } = condicoesRapidas(q);
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) condicoes.push(sqlComValores(compilado, (v) => principal.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroMdfe('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const de = `FROM cad_mdfe m
		LEFT JOIN empresas e ON e.FILIAL = m.filial
		LEFT JOIN series s ON s.CODIGO = m.serie
		LEFT JOIN transacoes tr ON tr.FILIAL = m.filial AND tr.CODIGO = m.transacao`;
	const where = `WHERE m.codigo <> 0${condicoes.map((c) => ` AND ${c}`).join('')}${condicaoFiliais}`;
	const contar = async () => Number((await consultar(`SELECT COUNT(*) total ${de} ${where}`, repl))[0].total);
	if (q.somente_total === '1') return { total: await contar() };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const select = comBancos(`SELECT m.codigo, m.filial, ${filtros.EMPRESA} empresa, TRIM(s.NOME) serie_nome, TRIM(s.SERIE) serie, m.numero_mdfe numero,
		m.data_emissao, m.hora_emissao, m.situacao_mdfe situacao, m.CANCELADA cancelada, m.ERRO_GRAV erro_gravacao,
		m.veiculo_placa placa, m.total_peso_bruto peso_bruto, m.protocolo_mdfe > 0 tem_protocolo, m.chave_mdfe chave_acesso${colunasGrid.selectExtra(catalogo, extras)}`);
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const [total, linhas] = await Promise.all([contar(), consultar(`${select} ${de} ${where} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl)]);
	return { total, data: linhas.map(paraTela) };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, m.codigo DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, m.codigo DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: mais recentes primeiro
	return 'm.data_emissao DESC, m.codigo DESC';
}

/** Linha no formato da tela: código codificado, datas ISO, nome da situação e o que se pode fazer com o MDF-e. */
function paraTela(linha) {
	const situacao = linha.situacao;
	const temProtocolo = Number(linha.tem_protocolo) === 1;
	const { chave_acesso: chave, ...dados } = linha;
	return {
		...dados,
		codigo: helper.verificarCodificarPk(linha.codigo),
		data_emissao: dataIso(linha.data_emissao),
		situacao_nome: t.SITUACOES[situacao] || situacao,
		tem_protocolo: temProtocolo,
		pode_excluir: t.EXCLUIVEIS.includes(situacao) && !temProtocolo,
		pode_baixar_xml: t.COM_XML.includes(situacao),
		...sysnfMdfe.acoes({ situacao, cancelada: linha.cancelada, chave, protocolo: temProtocolo ? 1 : 0 }),
	};
}

/** MDF-e completo (dados, veículo, reboque, carga, seguro e as listas) — só de empresa liberada ao usuário. */
async function ler(id, { filialLiberada }) {
	await exigirTabela();
	const codigo = codigoReal(id);
	const [m] = await consultar(comBancos(`SELECT m.*, ${filtros.EMPRESA} empresa, TRIM(s.NOME) serie_nome, TRIM(s.SERIE) serie_numero,
		CONCAT(m.transacao, ' - ', IFNULL(TRIM(tr.NOME), '')) transacao_nome,
		${filtros.municipio('m.municipio_carregamento')} municipio_carregamento_nome,
		${filtros.municipio('m.municipio_descarregamento')} municipio_descarregamento_nome
		FROM cad_mdfe m
		LEFT JOIN empresas e ON e.FILIAL = m.filial
		LEFT JOIN series s ON s.CODIGO = m.serie
		LEFT JOIN transacoes tr ON tr.FILIAL = m.filial AND tr.CODIGO = m.transacao
		WHERE m.codigo = :codigo`), { codigo });
	if (!m) throw new ErroMdfe('nao_encontrado', `MDF-e ${id} não encontrado.`);
	if (!(await filialLiberada(m.filial))) throw new ErroMdfe('sem_acesso', `Você não tem acesso à empresa ${m.filial}.`);

	const [condutores, ciots, notas, trajeto, seguros, xml] = await Promise.all([
		opcional(consultar('SELECT TRIM(nome) nome, TRIM(cpfcnpj) cpf_cnpj FROM cad_mdfe_condutor WHERE codigo_mdfe = :codigo ORDER BY codigo', { codigo })),
		opcional(consultar('SELECT TRIM(reponsavel) responsavel, TRIM(cpfcnpj) cpf_cnpj, numero FROM cad_mdfe_ciot WHERE codigo_mdfe = :codigo ORDER BY codigo', { codigo })),
		opcional(consultar('SELECT TRIM(chave_acesso) chave, chave_mvto faturamento FROM cad_mdfe_xml WHERE codigo_mdfe = :codigo ORDER BY codigo', { codigo })),
		opcional(consultar('SELECT codigo_uf FROM cad_mdfe_trajeto WHERE codigo_mdfe = :codigo ORDER BY codigo', { codigo })),
		opcional(consultar(`SELECT TRIM(sg.NOME) seguradora, TRIM(sg.CNPJ) cnpj, TRIM(ms.APOLICE) apolice, TRIM(ms.AVERBACAO) averbacao
			FROM mdfe_seguros ms LEFT JOIN seguradora sg ON sg.ID = ms.ID_SEGURADORA WHERE ms.CODIGO_MDFE = :codigo ORDER BY ms.ID`, { codigo })),
		opcional(consultar('SELECT LENGTH(XML_NFE) > 0 autorizado, LENGTH(XML_PED_CANC) > 0 cancelamento FROM xml_mdfe WHERE FATUR = :codigo ORDER BY CODIGO DESC LIMIT 1', { codigo })),
	]);
	const tela = paraTela({ ...m, codigo: m.codigo, numero: m.numero_mdfe, situacao: m.situacao_mdfe, cancelada: m.CANCELADA, tem_protocolo: Number(m.protocolo_mdfe) > 0, chave_acesso: m.chave_mdfe });
	const nome = (mapa, valor) => mapa[valor] || mapa[Number(valor)] || '';
	return {
		codigo: tela.codigo,
		filial: m.filial,
		empresa: m.empresa,
		serie: m.serie_numero,
		serie_nome: m.serie_nome,
		numero: m.numero_mdfe,
		transacao: m.transacao_nome,
		situacao: m.situacao_mdfe,
		situacao_nome: tela.situacao_nome,
		cancelada: m.CANCELADA === 'S',
		erro_gravacao: m.ERRO_GRAV === 'S',
		tipo_emitente: Number(m.tipo_emitente) || null,
		pode_excluir: tela.pode_excluir,
		pode_transmitir: tela.pode_transmitir,
		pode_consultar_sefaz: tela.pode_consultar_sefaz,
		pode_damdfe: tela.pode_damdfe,
		pode_encerrar: tela.pode_encerrar,
		pode_cancelar: tela.pode_cancelar,
		pode_recuperar_xml: tela.pode_recuperar_xml,
		usa_sysnf: await sysnfMdfe.usaSysnf(m.filial),
		xml: { autorizado: !!(xml[0] && Number(xml[0].autorizado) === 1) && tela.pode_baixar_xml, cancelamento: !!(xml[0] && Number(xml[0].cancelamento) === 1) },
		transmissao: {
			chave: (m.chave_mdfe || '').trim(), protocolo: Number(m.protocolo_mdfe) > 0 ? String(m.protocolo_mdfe) : '',
			ambiente: nome(t.AMBIENTES, m.ambiente_mdfe), tipo_emissao: m.emissao_mdfe, lote: Number(m.lote_mdfe) || '', recibo: Number(m.recibo_lote_mdfe) || '',
			ultimo_retorno: (m.ult_motivo_mdfe || '').trim(),
			data_emissao: dataIso(m.data_emissao), hora_emissao: m.hora_emissao,
			data_transmissao: dataIso(m.data_transmissao), hora_transmissao: dataIso(m.data_transmissao) ? m.hora_transmissao : '',
			data_encerramento: dataIso(m.DATA_ENCERRAMENTO), hora_encerramento: dataIso(m.DATA_ENCERRAMENTO) ? m.HORA_ENCERRAMENTO : '',
		},
		transporte: {
			emitente: nome(t.EMITENTES, m.tipo_emitente), transportador: nome(t.TRANSPORTADORES, m.tipo_transportador),
			tipo_transporte: nome(t.TRANSPORTES, m.tipo_transporte), unidade_carga: nome(t.UNIDADES_CARGA, m.unidade_carga),
			rntrc: (m.info_rodo_rntrc || '').trim(), carroceria: nome(t.CARROCERIAS, m.info_rodo_tipo_carroceria), rodado: nome(t.RODADOS, m.info_rodo_tipo_rodado),
			carga_fracionada: m.CARGA_FRACIONADA === 'S',
		},
		percurso: {
			carregamento: { uf: m.uf_carregamento, municipio: m.municipio_carregamento_nome || String(m.municipio_carregamento || ''), cep: cep(m.CEP_CARREGAMENTO) },
			descarregamento: { uf: m.uf_descarregamento, municipio: m.municipio_descarregamento_nome || String(m.municipio_descarregamento || ''), cep: cep(m.CEP_DESCARREGAMENTO) },
			trajeto: trajeto.map((x) => t.UF_IBGE[Number(x.codigo_uf)] || String(x.codigo_uf)),
		},
		veiculo: {
			placa: (m.veiculo_placa || '').trim(), uf: m.veiculo_uf, renavam: (m.veiculo_renavan || '').trim(), tara: Number(m.veiculo_tara) || 0,
			eixos: m.QUANTIDADE_EIXOS_VEICULO && m.QUANTIDADE_EIXOS_VEICULO !== 'NENHUM' ? m.QUANTIDADE_EIXOS_VEICULO : '',
			proprio: m.veiculo_pertence_emissor !== 'N',
			proprietario: m.veiculo_pertence_emissor === 'N' ? {
				nome: m.veiculo_pertence_emissor_razao, cpf_cnpj: m.veiculo_pertence_emissor_cpfcnpj, rntrc: m.veiculo_pertence_emissor_rntrc,
				tipo: nome(t.PROPRIETARIOS, m.veiculo_pertence_emissor_tipo_proprietario),
			} : null,
		},
		reboque: (m.reboque_placa || '').trim() ? {
			placa: m.reboque_placa.trim(), uf: m.reboque_uf, renavam: (m.reboque_renavan || '').trim(), tara: Number(m.reboque_tara) || 0,
			capacidade: Number(m.reboque_capacidade) || 0, carroceria: nome(t.CARROCERIAS, m.reboque_tipo_carroceria),
		} : null,
		carga: {
			valor: Number(m.total_valor_total_carga) || 0, peso_bruto: Number(m.total_peso_bruto) || 0, unidade_peso: (UNIDADES_PESO[m.total_unidade] || 'Kg').toUpperCase(),
			quantidade_nfe: Number(m.total_nfe) || 0, quantidade_cte: Number(m.total_cte) || 0,
			produto: (m.NOME_PRODUTO_PREDOMINANTE || '').trim(), ncm: (m.NCM_PRODUTO_PREDOMINANTE || '').trim(), lacre: (m.numero_lacre || '').trim(),
			contratante: (m.NOME_CONTRATANTE || '').trim(), contratante_documento: (m.CPF_CNPJ_CONTRATANTE || '').trim(),
		},
		condutores, ciots, notas, seguros,
		observacoes: [m.Observacoes, m.dados1, m.dados2, m.dados3, m.dados4, m.dados5].map((x) => (x || '').trim()).filter(Boolean),
	};
}

/**
 * MDF-e completo com o pagamento do frete: `pagamentos` são os informados no próprio MDF-e e `pagamento_origem`, de onde sai o
 * que vai no XML ('MDFE', 'CTE' ou null). Separado de ler() porque só o detalhe precisa das consultas aos CT-e.
 */
async function detalhar(id, opcoes) {
	const mdfe = await ler(id, opcoes);
	const codigo = codigoReal(id);
	const pagamentos = await pagamentoFrete.ler(consultar, codigo);
	let doCte = [];
	if (!pagamentos.length) {
		const documentos = await consultar(`SELECT chave_mvto codigo, TRIM(chave_acesso) chave FROM cad_mdfe_xml
			WHERE codigo_mdfe = :codigo AND (tipo_doc = 'CTE' OR SUBSTRING(TRIM(chave_acesso), 21, 2) = '57') ORDER BY codigo`, { codigo });
		// Para no primeiro CT-e com parcelas e conta: basta um para a origem ser o CT-e
		for (const doc of documentos) {
			doCte = await pagamento.doMdfe(consultar, mdfe.filial, [{ ...doc, tipo: 'CTE' }]);
			if (pagamentoFrete.origem([], doCte)) break;
		}
	}
	return { ...mdfe, pagamentos, pagamento_origem: pagamentoFrete.origem(pagamentos, doCte) };
}

/** XML guardado do MDF-e (autorizado ou do cancelamento) para baixar: { nome, conteudo }. */
async function xml(id, tipo, opcoes) {
	const mdfe = await ler(id, opcoes);
	const cancelamento = tipo === 'cancelamento';
	if (!t.COM_XML.includes(mdfe.situacao)) {
		throw new ErroMdfe('sem_xml', 'Só há XML de MDF-e autorizado, encerrado, cancelado ou denegado.');
	}
	if (cancelamento && !mdfe.cancelada && mdfe.situacao !== 'C') throw new ErroMdfe('sem_xml', 'Este MDF-e não está cancelado.');
	const [x] = await consultar(`SELECT ${cancelamento ? 'XML_PED_CANC' : 'XML_NFE'} xml FROM xml_mdfe WHERE FATUR = :codigo ORDER BY CODIGO DESC LIMIT 1`,
		{ codigo: codigoReal(id) });
	if (!x || !x.xml) {
		throw new ErroMdfe('sem_xml', cancelamento ? 'Não há XML de cancelamento guardado para este MDF-e.'
			: 'Não há XML guardado para este MDF-e. Use "Recuperar XML".');
	}
	const base = mdfe.transmissao.chave || `mdfe-${mdfe.numero}`;
	return { nome: `${base}${cancelamento ? '-procEventoMDFe' : '-mdfe'}.xml`, conteudo: String(x.xml), mdfe };
}

/**
 * Exclui os MDF-e informados, tudo ou nada: só não transmitidos ou rejeitados e sem protocolo, de empresas
 * liberadas ao usuário. Apaga junto condutores, CIOT, notas, trajeto, seguros e XML (como o desktop) e o pagamento do frete.
 * Devolve os registros excluídos (para o log).
 */
async function excluir(ids, { filialLiberada }) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroMdfe('invalido', 'Informe os MDF-e a excluir.');
	if (codigos.length > 100) throw new ErroMdfe('invalido', 'Exclua no máximo 100 MDF-e por vez.');

	const registros = [];
	for (const codigo of codigos) registros.push(await ler(codigo, { filialLiberada }));
	const bloqueados = registros.filter((r) => !r.pode_excluir)
		.map((r) => ({ codigo: r.codigo, descricao: `${r.serie_nome || r.serie}-${r.numero}`, motivo: r.situacao_nome }));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.descricao} (${b.motivo})`).join('; ');
		throw new ErroMdfe('nao_permitido', `Nenhum MDF-e foi excluído. Só é possível excluir MDF-e não transmitido ou rejeitado, sem protocolo na SEFAZ: ${lista}.`, { bloqueados });
	}

	await principal.transaction(async (transaction) => {
		// Trava e confere de novo antes de apagar qualquer coisa: o MDF-e pode ter sido transmitido pelo desktop
		const livres = await consultar(`SELECT codigo FROM cad_mdfe WHERE codigo IN (:codigos)
			AND situacao_mdfe IN ('N', 'R') AND protocolo_mdfe = 0 FOR UPDATE`, { codigos }, transaction);
		if (livres.length !== codigos.length) {
			throw new ErroMdfe('nao_permitido', 'Nenhum MDF-e foi excluído: a situação de algum deles mudou (foi transmitido?). Atualize a lista e tente de novo.');
		}
		for (const { tabela, coluna } of FILHAS) {
			await principal.query(`DELETE FROM ${tabela} WHERE ${coluna} IN (:codigos)`, { replacements: { codigos }, transaction })
				.catch((erro) => { if (!TABELA_AUSENTE.includes(codigoDoErro(erro))) throw erro; });
		}
		await principal.query('DELETE FROM cad_mdfe WHERE codigo IN (:codigos)', { replacements: { codigos }, transaction });
	});
	return registros;
}

module.exports = { ErroMdfe, opcoesDaTela, listar, ler, detalhar, xml, excluir, condicoesRapidas };
