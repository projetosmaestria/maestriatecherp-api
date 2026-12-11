const crypto = require('crypto');
const banco = require('./banco');
const codigos = require('./codigos');
const leitor = require('./leitor');
const filiais = require('../../../utils/filiais_usuario');
const notificacao = require('../../../utils/notificacao');
const helper = require('../../../utils/helper.util');

/*
 * Importação do arquivo OCOREN e efeito das ocorrências de entrega (serviço único: importação, vínculo manual,
 * reprocessamento e a rota antiga POST /expedicao/nf/:id — registrarEntrega — passam por aqui). Comportamento do desktop (uFrmImportacaoArquivoOcorren.pas, btnGravarClick) com as
 * correções aprovadas em 22/11/2026 (docs/ocoren/decisoes.md):
 *
 *  - Empresa pelo CNPJ do emissor (só dígitos; empresas.CNPJ tem máscara). Sem empresa: situação E.
 *  - Nota: própria (series.ORIGEM = 'P'), não cancelada, mesma empresa, número e série fiscal (D1 — o desktop pegava a
 *    primeira com o número). Nenhuma: N; mais de uma: M (pendentes, com "Vincular nota" e "Reprocessar").
 *  - Empresa não liberada ao usuário: a linha não é gravada (conta como ignorada) — decisão 12.
 *  - Repetida (mesmo emissor, série, número, código e data/hora, em qualquer arquivo): não grava de novo — decisão 6;
 *    também não reaplica se o histórico do rastreio já tem a mesma ocorrência (gravada pelo desktop).
 *  - Efeito pelo configurador (ocorrencia_entrega_codigo; padrão em codigos.js): ENTREGUE preenche DATA_ENTREGA e COLETA
 *    preenche DATA_COLETA, as duas só quando vazias; previsão vazia <- previsão do pedido; código de rastreio vazio <-
 *    número da nota; COD_ORCAMENTO <- pedido da nota; histórico sempre (ORIGEM_ACAO = ARQUIVO_OCOREN, TIPO_ACAO =
 *    DESCRICAO = "NN - Descrição", como o desktop, para os relatórios dele continuarem lendo).
 *  - Coleta/entrega mudou: pendências de integração como o desktop (AnyMarket, Plug4Market, VTEX, Magento 2), só com a
 *    integração ativa e ATUALIZAR_PEDIDO_OCORREN = 'S' na empresa da nota, e o pedido vindo daquela loja.
 *  - Devolução/recusa: só informa (sem movimento, sem mudar situação de pedido ou nota).
 *  - Uma transação por arquivo (D6); linha inválida vira erro da linha (D7).
 *  - Avisos pelo sino (notificacao.criar) conforme o configurador: vendedor do pedido, usuários e grupos.
 */

const { PRI, PUB, consultar, executar, inserir, agora, ErroOcoren } = banco;

const SITUACOES = {
	A: 'Aplicada',
	N: 'Nota não encontrada',
	M: 'Mais de uma nota',
	E: 'Empresa não encontrada',
	R: 'Repetida',
	L: 'Empresa não liberada para você',
};
const EFEITOS_VALIDOS = Object.keys(codigos.EFEITOS);
const digitos = (v) => String(v || '').replace(/\D/g, '');
const lista = (v) => [...new Set(String(v || '').split(',').map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x) && x > 0))];
const hash = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ------------------------------------------------------------------ configurador

/** Configuração de todos os códigos: padrão (codigos.js) + o que foi gravado em ocorrencia_entrega_codigo. */
async function configuracao(transaction = null) {
	const gravados = await consultar(`SELECT CODIGO codigo, DESCRICAO descricao, EFEITO efeito, AVISAR_VENDEDOR avisar_vendedor,
		AVISAR_USUARIOS avisar_usuarios, AVISAR_GRUPOS avisar_grupos, USUARIO_ID usuario_id,
		DATE_FORMAT(ATUALIZADO_EM, '%Y-%m-%d %H:%i:%s') atualizado_em
		FROM ${PRI()}.ocorrencia_entrega_codigo`, {}, transaction);
	const mapa = new Map(codigos.padroes().map((c) => [c.codigo, c]));
	for (const g of gravados) {
		const codigo = codigos.normalizar(g.codigo);
		if (!codigo) continue;
		mapa.set(codigo, {
			codigo,
			descricao: codigos.descricao(codigo),
			efeito: EFEITOS_VALIDOS.includes(g.efeito) ? g.efeito : codigos.efeitoPadrao(codigo),
			avisar_vendedor: g.avisar_vendedor === 'S' ? 'S' : 'N',
			avisar_usuarios: lista(g.avisar_usuarios),
			avisar_grupos: lista(g.avisar_grupos),
			padrao: false,
			usuario_id: g.usuario_id,
			atualizado_em: g.atualizado_em,
		});
	}
	return mapa;
}

function configDoCodigo(mapa, codigo) {
	const c = codigos.normalizar(codigo);
	return mapa.get(c) || { codigo: c, descricao: codigos.descricao(c), efeito: codigos.efeitoPadrao(c), avisar_vendedor: codigos.avisarVendedorPadrao(c), avisar_usuarios: [], avisar_grupos: [], padrao: true };
}

/** Valida e grava a configuração de um código. Devolve { antes, depois }. Lança ErroOcoren 422 com todos os problemas. */
async function gravarCodigo(codigoBruto, dados, usuarioId) {
	const codigo = codigos.normalizar(codigoBruto);
	const erros = [];
	if (!codigo) erros.push('Código de ocorrência inválido (use 00 a 999).');
	const efeito = String(dados.efeito || '').toUpperCase();
	if (!EFEITOS_VALIDOS.includes(efeito)) erros.push('Escolha o efeito: marca a entrega, marca a coleta, problema ou só informa.');
	// Códigos como as buscas de colaborador e grupo devolvem (codificados quando a empresa usa COD_HASHED)
	const decodificar = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => helper.verificarDecodificarPk(String(x).trim())).join(',');
	const usuarios = lista(decodificar(dados.avisar_usuarios));
	const grupos = lista(decodificar(dados.avisar_grupos));
	if (usuarios.length) {
		const achados = (await consultar(`SELECT CODIGO c FROM ${PUB()}.cad_vend WHERE CODIGO IN (:u)`, { u: usuarios })).map((x) => Number(x.c));
		const faltam = usuarios.filter((u) => !achados.includes(u));
		if (faltam.length) erros.push(`${faltam.length === 1 ? 'Colaborador não encontrado' : 'Colaboradores não encontrados'}: ${faltam.join(', ')}.`);
	}
	if (grupos.length) {
		const achados = (await consultar(`SELECT ID c FROM ${PRI()}.grupo_usuario WHERE ID IN (:g)`, { g: grupos })).map((x) => Number(x.c));
		const faltam = grupos.filter((g) => !achados.includes(g));
		if (faltam.length) erros.push(`${faltam.length === 1 ? 'Grupo de usuários não encontrado' : 'Grupos de usuários não encontrados'}: ${faltam.join(', ')}.`);
	}
	if (String(usuarios.join(',')).length > 255 || String(grupos.join(',')).length > 255) erros.push('Lista de avisos grande demais.');
	if (erros.length) throw new ErroOcoren(422, `Revise os campos:<br>${erros.join('<br>')}`, { erros });
	const antes = configDoCodigo(await configuracao(), codigo);
	const avisarVendedor = dados.avisar_vendedor === true || dados.avisar_vendedor === 'S' ? 'S' : 'N';
	await executar(`INSERT INTO ${PRI()}.ocorrencia_entrega_codigo (CODIGO, DESCRICAO, EFEITO, AVISAR_VENDEDOR, AVISAR_USUARIOS, AVISAR_GRUPOS, USUARIO_ID, ATUALIZADO_EM)
		VALUES (:codigo, :descricao, :efeito, :vendedor, :usuarios, :grupos, :usuario, :agora)
		ON DUPLICATE KEY UPDATE DESCRICAO = VALUES(DESCRICAO), EFEITO = VALUES(EFEITO), AVISAR_VENDEDOR = VALUES(AVISAR_VENDEDOR),
		  AVISAR_USUARIOS = VALUES(AVISAR_USUARIOS), AVISAR_GRUPOS = VALUES(AVISAR_GRUPOS), USUARIO_ID = VALUES(USUARIO_ID), ATUALIZADO_EM = VALUES(ATUALIZADO_EM)`, {
		codigo, descricao: codigos.descricao(codigo).slice(0, 100), efeito, vendedor: avisarVendedor,
		usuarios: usuarios.join(','), grupos: grupos.join(','), usuario: Number(usuarioId) || 0, agora: agora(),
	});
	const depois = configDoCodigo(await configuracao(), codigo);
	return { antes, depois };
}

// ------------------------------------------------------------------ casamento

async function empresasPorCnpj(transaction) {
	const linhas = await consultar(`SELECT FILIAL filial, CNPJ cnpj, NOME_REDUZ nome FROM ${PRI()}.empresas ORDER BY FILIAL`, {}, transaction);
	const mapa = new Map();
	for (const e of linhas) {
		const c = digitos(e.cnpj);
		if (c && !mapa.has(c)) mapa.set(c, { filial: Number(e.filial), nome: String(e.nome || '').trim() });
	}
	return mapa;
}

async function transportadorasPorCnpj(cnpjs, transaction) {
	const lista_ = [...new Set(cnpjs.filter((c) => c && c.length === 14))];
	if (!lista_.length) return new Map();
	const linhas = await consultar(`SELECT CODIGO codigo, CNPJ cnpj FROM ${PUB()}.cad_forn
		WHERE REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '/', ''), '-', '') IN (:l) ORDER BY CODIGO`, { l: lista_ }, transaction);
	const mapa = new Map();
	for (const t of linhas) { const c = digitos(t.cnpj); if (!mapa.has(c)) mapa.set(c, Number(t.codigo)); }
	return mapa;
}

/** Série do arquivo × série fiscal da nota: numéricas comparadas como número ("1" = "001"); vazia no arquivo aceita qualquer. */
function serieIgual(doArquivo, daNota) {
	const a = String(doArquivo || '').trim().toUpperCase();
	const b = String(daNota || '').trim().toUpperCase();
	if (!a) return true;
	if (/^\d+$/.test(a) && /^\d+$/.test(b)) return Number(a) === Number(b);
	return a === b;
}

/** Notas próprias não canceladas da empresa com o número (e série) do arquivo. */
async function notasCandidatas(filial, numero, serie, transaction) {
	const linhas = await consultar(`SELECT n.CODIGO nota, n.FILIAL filial, n.NUMERO_NF numero, TRIM(s.SERIE) serie, IFNULL(n.PEDIDO, 0) pedido,
		IFNULL(n.TRANSPORTADORA, 0) transportadora, n.CLI_FOR cli_for, n.CODIGO_CLI_FOR cliente, IFNULL(o.VENDEDOR, 0) vendedor
		FROM ${PRI()}.cad_nf n
		JOIN ${PRI()}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL
		LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = n.PEDIDO AND n.PEDIDO > 0
		WHERE n.FILIAL = :filial AND n.NUMERO_NF = :numero AND s.ORIGEM = 'P' AND IFNULL(n.CANCELADA, 'N') <> 'S'`, { filial, numero }, transaction);
	return linhas.filter((n) => serieIgual(serie, n.serie));
}

/** Nota pelo código (vínculo manual): só própria e não cancelada. */
async function notaPorCodigo(codigo, transaction) {
	const [n] = await consultar(`SELECT n.CODIGO nota, n.FILIAL filial, n.NUMERO_NF numero, TRIM(s.SERIE) serie, IFNULL(n.PEDIDO, 0) pedido,
		IFNULL(n.TRANSPORTADORA, 0) transportadora, n.CLI_FOR cli_for, n.CODIGO_CLI_FOR cliente, IFNULL(o.VENDEDOR, 0) vendedor,
		IFNULL(n.CANCELADA, 'N') cancelada, s.ORIGEM origem
		FROM ${PRI()}.cad_nf n
		LEFT JOIN ${PRI()}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL
		LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = n.PEDIDO AND n.PEDIDO > 0
		WHERE n.CODIGO = :codigo`, { codigo: Number(codigo) || 0 }, transaction);
	return n || null;
}

/**
 * Situação de cada ocorrência lida, sem gravar nada (prévia e importação usam a mesma análise).
 * Devolve as linhas com: situacao (A/N/M/E/R/L), filial, nota, efeito, mensagem.
 */
async function analisar(req, lido, transaction = null) {
	const [empresas, config] = await Promise.all([empresasPorCnpj(transaction), configuracao(transaction)]);
	const transportadoras = await transportadorasPorCnpj(lido.transportadoras.map((t) => t.cnpj), transaction);
	const vistas = new Set();
	const linhas = [];
	for (const o of lido.ocorrencias) {
		const cfg = configDoCodigo(config, o.codigo);
		const l = { ...o, efeito: cfg.efeito, config: cfg, filial: null, empresa_nome: '', nota: null, situacao: 'A', mensagem: '',
			transportadora_id: transportadoras.get(o.transportadora_cnpj) || null };
		const chave = [o.cnpj_emissor, o.serie, o.numero_nf, o.codigo, o.data_hora].join('|');
		const empresa = empresas.get(o.cnpj_emissor);
		if (vistas.has(chave)) {
			l.situacao = 'R'; l.mensagem = 'Repetida no próprio arquivo.';
		} else if ((await consultar(`SELECT ID id FROM ${PRI()}.ocorrencia_entrega WHERE CNPJ_EMISSOR = :c AND SERIE = :s AND NUMERO_NF = :n AND CODIGO = :cod AND DATA_HORA = :dh LIMIT 1`,
			{ c: o.cnpj_emissor, s: o.serie, n: o.numero_nf, cod: o.codigo, dh: o.data_hora }, transaction)).length) {
			l.situacao = 'R'; l.mensagem = 'Já importada em outro arquivo.';
		} else if (!empresa) {
			l.situacao = 'E'; l.mensagem = 'O CNPJ do emissor não é de nenhuma empresa cadastrada.';
		} else {
			l.filial = empresa.filial;
			l.empresa_nome = empresa.nome;
			if (!(await filiais.liberada(req, empresa.filial))) {
				l.situacao = 'L'; l.mensagem = 'Empresa não liberada para você (Colaboradores > Liberação de filial): a linha não é gravada.';
			} else {
				const notas = await notasCandidatas(empresa.filial, o.numero_nf, o.serie, transaction);
				if (!notas.length) { l.situacao = 'N'; l.mensagem = 'Nenhuma nota própria e não cancelada com esse número e série nesta empresa.'; }
				else if (notas.length > 1) { l.situacao = 'M'; l.mensagem = `${notas.length} notas com esse número e série: vincule a certa.`; }
				else {
					l.nota = notas[0];
					if (l.transportadora_id && Number(l.nota.transportadora) && Number(l.nota.transportadora) !== l.transportadora_id) {
						l.mensagem = 'A transportadora do arquivo é diferente da transportadora da nota (pode ser redespacho).';
					}
				}
			}
		}
		vistas.add(chave);
		linhas.push(l);
	}
	return linhas;
}

function resumo(linhas, lido) {
	const conta = (s) => linhas.filter((l) => l.situacao === s).length;
	return {
		linhas: lido.linhas,
		ocorrencias: linhas.length,
		aplicar: conta('A'),
		repetidas: conta('R'),
		pendentes: conta('N') + conta('M') + conta('E'),
		ignoradas: conta('L'),
		erros: lido.erros.length,
		entregas: linhas.filter((l) => l.situacao === 'A' && l.efeito === 'ENTREGUE').length,
		coletas: linhas.filter((l) => l.situacao === 'A' && l.efeito === 'COLETA').length,
		problemas: linhas.filter((l) => l.situacao !== 'R' && l.situacao !== 'L' && l.efeito === 'PROBLEMA').length,
	};
}

/** Linha da prévia para a tela (sem os objetos internos). */
function linhaPublica(l) {
	return {
		linha: l.linha, cnpj_emissor: l.cnpj_emissor, filial: l.filial, empresa_nome: l.empresa_nome, serie: l.serie, numero_nf: l.numero_nf,
		codigo: l.codigo, descricao: l.descricao, efeito: l.efeito, efeito_texto: codigos.EFEITOS[l.efeito], data_hora: l.data_hora,
		codigo_observacao: l.codigo_observacao, observacao_texto: codigos.OBSERVACOES[l.codigo_observacao] || '', texto_livre: l.texto_livre,
		transportadora_cnpj: l.transportadora_cnpj, transportadora_nome: l.transportadora_nome, transportadora_id: l.transportadora_id,
		nota_id: l.nota ? l.nota.nota : null, pedido_id: l.nota && Number(l.nota.pedido) ? Number(l.nota.pedido) : null,
		situacao: l.situacao, situacao_texto: SITUACOES[l.situacao], mensagem: l.mensagem,
		ct_numero: l.ct_numero, ct_serie: l.ct_serie, ct_filial: l.ct_filial,
	};
}

/** Lê o arquivo e confere o tamanho/conteúdo. Lança ErroOcoren 422. */
function lerArquivo({ nome, buffer }) {
	if (!buffer || !buffer.length) throw new ErroOcoren(422, 'O arquivo está vazio.');
	if (buffer.length > 5 * 1024 * 1024) throw new ErroOcoren(422, 'O arquivo passa de 5 MB.');
	const lido = leitor.ler(buffer);
	if (!lido.layout) throw new ErroOcoren(422, lido.erros.map((e) => e.mensagem).join('<br>'), { erros: lido.erros });
	if (!lido.ocorrencias.length) {
		throw new ErroOcoren(422, `O arquivo ${nome || ''} não tem nenhuma ocorrência válida.`, { erros: lido.erros });
	}
	return lido;
}

async function arquivoJaImportado(h, transaction) {
	const [a] = await consultar(`SELECT ID id, NOME_ARQUIVO nome, DATE_FORMAT(IMPORTADO_EM, '%d/%m/%Y %H:%i') importado_em
		FROM ${PRI()}.arquivo_ocoren WHERE HASH = :h`, { h }, transaction);
	return a || null;
}

/** POST previa: o que a importação faria, sem gravar. */
async function previa(req, arquivo) {
	const lido = lerArquivo(arquivo);
	const h = hash(arquivo.buffer);
	const linhas = await analisar(req, lido);
	return {
		arquivo: {
			nome: arquivo.nome, layout: lido.layout, cabecalho: lido.cabecalho, transportadoras: lido.transportadoras,
			ja_importado: await arquivoJaImportado(h),
		},
		resumo: resumo(linhas, lido),
		linhas: linhas.map(linhaPublica),
		erros: lido.erros,
		ignorados: lido.ignorados,
	};
}

// ------------------------------------------------------------------ efeito

const dataTexto = (campo) => `IF(${campo} IS NULL OR ${campo} < '1900-01-01', NULL, DATE_FORMAT(${campo}, '%Y-%m-%d %H:%i:%s'))`;
const ZERO = '0000-00-00 00:00:00';

/** Rastreio atual da nota (o de maior código, como o desktop). */
async function rastreioDaNota(nota, transaction) {
	const [r] = await consultar(`SELECT CODIGO codigo, COD_ORCAMENTO pedido, TRIM(COD_RASTREIO) cod_rastreio,
		${dataTexto('DATA_COLETA')} coleta, ${dataTexto('DATA_ENTREGA')} entrega, ${dataTexto('DATA_PREVISAO_ENTREGA')} previsao
		FROM ${PRI()}.codigo_rastreamento WHERE COD_NF = :nota ORDER BY CODIGO DESC LIMIT 1`, { nota }, transaction);
	return r || null;
}

async function previsaoDoPedido(pedido, transaction) {
	if (!Number(pedido)) return null;
	const [p] = await consultar(`SELECT IF(PREVISAO_ENTREGA IS NULL OR PREVISAO_ENTREGA < '1900-01-01', NULL,
		CONCAT(DATE_FORMAT(PREVISAO_ENTREGA, '%Y-%m-%d'), ' ', IFNULL(TIME_FORMAT(HORA_PREVISAO, '%H:%i:%s'), '00:00:00'))) previsao
		FROM ${PRI()}.cad_orca WHERE CODIGO = :p`, { p: Number(pedido) }, transaction);
	return p ? p.previsao : null;
}

/*
 * Integrações avisadas quando a coleta ou a entrega muda (uFrmImportacaoArquivoOcorren.pas l. 161-213 e
 * uFuncoesIntegracoes.pas): [API, tabela, condição do pedido, [objeto, prioridade, só com entrega]].
 */
const INTEGRACOES = [
	['ANYMARKET', 'integracao_anymarket', "IFNULL(o.COD_EXTERNO, 0) <> 0 AND o.ANYMARKET = 'S'", [['RASTREIO_TRANSPORTADORA', 20, false]]],
	['PLUG4MARKET', 'integracao_plug4market', "IFNULL(o.COD_EXTERNO, 0) <> 0 AND o.PLUG4MARKET = 'S'",
		[['RASTREIO_TRANSPORTADORA', 12, false], ['RASTREIO_TRANSPORTADORA_ENTREGUE', 13, true]]],
	['VTEX', 'integracao_vtex', "TRIM(IFNULL(o.ID_INTERNA, '')) <> '' AND o.VTEX = 'S'",
		[['RASTREIO_TRANSPORTADORA', 15, false], ['RASTREIO_TRANSPORTADORA_ENTREGUE', 16, false]]],
	// Magento 2: o desktop só enfileira o "entregue" (o envio com rastreio sai pela varredura da fila da web)
	['MAGENTO2', 'integracao_magento2', "IFNULL(o.COD_EXTERNO, 0) <> 0 AND o.MAGENTO2 = 'S'", [['RASTREIO_TRANSPORTADORA_ENTREGUE', 14, false]]],
];

async function pendenciasIntegracao(rastreioId, nota, entregue, transaction) {
	const geradas = [];
	if (!Number(nota.pedido)) return geradas;
	for (const [api, tabela, condicao, objetos] of INTEGRACOES) {
		try {
			const [ok] = await consultar(`SELECT 1 ok FROM ${PRI()}.${tabela} i JOIN ${PRI()}.cad_orca o ON o.CODIGO = :pedido
				WHERE i.EMPRESA_ID = :filial AND i.ATIVO = 'S' AND i.ATUALIZAR_PEDIDO_OCORREN = 'S' AND ${condicao} LIMIT 1`,
			{ pedido: Number(nota.pedido), filial: Number(nota.filial) }, transaction);
			if (!ok) continue;
			for (const [objeto, prioridade, soEntregue] of objetos) {
				if (soEntregue && !entregue) continue;
				await executar(`INSERT INTO ${PRI()}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
					VALUES (:id, :objeto, :api, :agora, :filial, :prioridade, '', 0, '')
					ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
				{ id: rastreioId, objeto, api, agora: agora(), filial: Number(nota.filial), prioridade }, transaction);
				geradas.push(`${api}:${objeto}`);
			}
		} catch (erro) {
			// Base sem a tabela/coluna da integração: a integração não existe nela (o desktop também só registra no log)
			if (!/doesn't exist|Unknown column/i.test(String(erro.message))) throw erro;
		}
	}
	return geradas;
}

// Origens do histórico do rastreio (enum de historico_codigo_rastreamento.ORIGEM_ACAO, a mesma do desktop)
const ORIGENS = ['SAX_MANUAL', 'SAX_AUTOMATICO', 'API', 'INTEGRACAO', 'ARQUIVO_OCORREN', 'ARQUIVO_CONEMB'];

/**
 * Aplica uma ocorrência casada com a nota: rastreio, histórico e integrações. Devolve
 * { rastreamentoId, historicoId, antes, depois, mudou, jaNoHistorico, integracoes }.
 * `origem`: ORIGEM_ACAO do histórico (padrão ARQUIVO_OCORREN; a marcação pela rota de expedição grava API).
 */
async function aplicar(o, nota, efeito, usuarioId, transaction, origem = 'ARQUIVO_OCORREN') {
	const origemAcao = ORIGENS.includes(origem) ? origem : 'ARQUIVO_OCORREN';
	const tipoAcao = codigos.textoDesktop(o.codigo);
	const [hist] = await consultar(`SELECT h.ID id, h.CODIGO_RASTREAMENTO_ID rastreio FROM ${PRI()}.historico_codigo_rastreamento h
		JOIN ${PRI()}.codigo_rastreamento r ON r.CODIGO = h.CODIGO_RASTREAMENTO_ID
		WHERE r.COD_NF = :nota AND h.DATA_HORA_ARQUIVO = :dh AND h.TIPO_ACAO = :tipo LIMIT 1`,
	{ nota: nota.nota, dh: o.data_hora, tipo: tipoAcao }, transaction);
	if (hist) return { rastreamentoId: hist.rastreio, historicoId: hist.id, mudou: false, jaNoHistorico: true, integracoes: [] };

	const atual = await rastreioDaNota(nota.nota, transaction);
	const antes = atual ? { pedido: atual.pedido, cod_rastreio: atual.cod_rastreio, coleta: atual.coleta, entrega: atual.entrega, previsao: atual.previsao }
		: { pedido: 0, cod_rastreio: '', coleta: null, entrega: null, previsao: null };
	const depois = { ...antes };
	if (efeito === 'COLETA' && !antes.coleta) depois.coleta = o.data_hora;
	if (efeito === 'ENTREGUE' && !antes.entrega) depois.entrega = o.data_hora;
	if (Number(nota.pedido)) depois.pedido = Number(nota.pedido);
	if (!antes.previsao) depois.previsao = (await previsaoDoPedido(nota.pedido, transaction)) || null;
	if (!String(antes.cod_rastreio || '').trim()) depois.cod_rastreio = String(nota.numero);

	let rastreamentoId;
	const repl = {
		pedido: Number(depois.pedido) || 0, nota: nota.nota, cod: String(depois.cod_rastreio).slice(0, 20),
		coleta: depois.coleta || ZERO, entrega: depois.entrega || ZERO, previsao: depois.previsao || ZERO, agora: agora(),
	};
	if (!atual) {
		rastreamentoId = await inserir(`INSERT INTO ${PRI()}.codigo_rastreamento (COD_ORCAMENTO, COD_NF, COD_RASTREIO, DATA_COLETA, DATA_PREVISAO_ENTREGA, DATA_ENTREGA, DATA_CADASTRO, OBSERVACOES)
			VALUES (:pedido, :nota, :cod, :coleta, :previsao, :entrega, :agora, '')`, repl, transaction);
	} else {
		rastreamentoId = atual.codigo;
		const mudancas = [];
		if (depois.pedido !== antes.pedido) mudancas.push('COD_ORCAMENTO = :pedido');
		if (depois.cod_rastreio !== antes.cod_rastreio) mudancas.push('COD_RASTREIO = :cod');
		if (depois.coleta !== antes.coleta) mudancas.push('DATA_COLETA = :coleta');
		if (depois.entrega !== antes.entrega) mudancas.push('DATA_ENTREGA = :entrega');
		if (depois.previsao !== antes.previsao) mudancas.push('DATA_PREVISAO_ENTREGA = :previsao');
		if (mudancas.length) {
			await executar(`UPDATE ${PRI()}.codigo_rastreamento SET ${mudancas.join(', ')} WHERE CODIGO = :id`, { ...repl, id: rastreamentoId }, transaction);
		}
	}
	const historicoId = await inserir(`INSERT INTO ${PRI()}.historico_codigo_rastreamento (CODIGO_RASTREAMENTO_ID, USUARIO_ID, DATA_HORA_ACAO, DATA_HORA_ARQUIVO, ORIGEM_ACAO, TIPO_ACAO, DESCRICAO)
		VALUES (:r, :u, :agora, :dh, :origem, :tipo, :tipo)`,
	{ r: rastreamentoId, u: Number(usuarioId) || 0, agora: agora(), dh: o.data_hora, origem: origemAcao, tipo: tipoAcao }, transaction);
	const mudou = depois.coleta !== antes.coleta || depois.entrega !== antes.entrega;
	const integracoes = mudou ? await pendenciasIntegracao(rastreamentoId, nota, !!depois.entrega, transaction) : [];
	return { rastreamentoId, historicoId, antes: atual ? antes : null, depois, mudou, jaNoHistorico: false, integracoes };
}

// ------------------------------------------------------------------ avisos

/** Usuários a avisar por ocorrência aplicada: vendedor do pedido, usuários e membros ativos dos grupos. */
async function destinatarios(aplicadas) {
	const grupos = [...new Set(aplicadas.flatMap((a) => a.config.avisar_grupos))];
	const membros = new Map();
	if (grupos.length) {
		const linhas = await consultar(`SELECT CODIGO c, GRUPO_USUARIO_ID g FROM ${PUB()}.cad_vend WHERE GRUPO_USUARIO_ID IN (:g) AND IFNULL(ATIVO, 'S') <> 'N'`, { g: grupos });
		for (const l of linhas) { const g = Number(l.g); if (!membros.has(g)) membros.set(g, []); membros.get(g).push(Number(l.c)); }
	}
	const porUsuario = new Map();
	for (const a of aplicadas) {
		const alvo = new Set(a.config.avisar_usuarios);
		if (a.config.avisar_vendedor === 'S' && Number(a.nota.vendedor)) alvo.add(Number(a.nota.vendedor));
		for (const g of a.config.avisar_grupos) (membros.get(g) || []).forEach((u) => alvo.add(u));
		for (const u of alvo) { if (!porUsuario.has(u)) porUsuario.set(u, []); porUsuario.get(u).push(a); }
	}
	return porUsuario;
}

/** Uma notificação por usuário com as ocorrências dele (falha no aviso nunca desfaz a importação). Sem `arquivoId`: ocorrência sem arquivo. */
async function avisar(aplicadas, arquivoId = null) {
	const avisos = aplicadas.filter((a) => a.config.avisar_vendedor === 'S' || a.config.avisar_usuarios.length || a.config.avisar_grupos.length);
	if (!avisos.length) return 0;
	let enviados = 0;
	try {
		const porUsuario = await destinatarios(avisos);
		for (const [usuario, itens] of porUsuario) {
			const linhas = itens.slice(0, 20).map((a) => `NF ${a.ocorrencia.numero_nf}${Number(a.nota.pedido) ? ` (pedido ${a.nota.pedido})` : ''}: ${codigos.textoDesktop(a.ocorrencia.codigo)}${a.ocorrencia.texto_livre ? ` - ${a.ocorrencia.texto_livre}` : ''}`);
			if (itens.length > 20) linhas.push(`... e mais ${itens.length - 20}.`);
			try {
				await notificacao.criar(usuario, {
					tipo: 'OCORRENCIA_ENTREGA',
					titulo: itens.length === 1 ? `Ocorrência de entrega: NF ${itens[0].ocorrencia.numero_nf}` : `${itens.length} ocorrências de entrega`,
					mensagem: linhas.join('\n'),
					// Sem arquivo (entrega marcada pela rota de expedição): o aviso aponta para o rastreio da nota
					link: arquivoId ? `sales/delivery_occurrences?arquivo=${arquivoId}` : 'sales/delivery_occurrences',
					registroTabela: arquivoId ? 'arquivo_ocoren' : 'codigo_rastreamento',
					registroId: arquivoId || itens[0].rastreamentoId,
				});
				enviados += 1;
			} catch (erro) {
				console.error('[OCOREN] aviso não enviado ao usuário', usuario, erro.message);
			}
		}
	} catch (erro) {
		console.error('[OCOREN] erro ao montar os avisos:', erro.message);
	}
	return enviados;
}

// ------------------------------------------------------------------ importação

/**
 * POST importar: grava o arquivo e as ocorrências numa transação e aplica os efeitos. Devolve
 * { arquivoId, resumo, linhas, aplicadas: [{ ocorrenciaId, rastreamentoId, antes, depois, nota }] } — a auditoria e os
 * avisos ficam com quem chama (controller), depois do commit.
 */
async function importar(req, arquivo) {
	const lido = lerArquivo(arquivo);
	const h = hash(arquivo.buffer);
	const ja = await arquivoJaImportado(h);
	if (ja) throw new ErroOcoren(409, `Este arquivo já foi importado em ${ja.importado_em} (arquivo nº ${ja.id}, ${ja.nome}).`, { arquivo_id: ja.id });
	const usuarioId = Number(req.userId) || 0;
	const transp = lido.transportadoras[0] || { cnpj: '', nome: '' };
	try {
		return await banco.emTransacao(async (t) => {
			const linhas = await analisar(req, lido, t);
			const transportadoras = await transportadorasPorCnpj([transp.cnpj], t);
			const arquivoId = await inserir(`INSERT INTO ${PRI()}.arquivo_ocoren (NOME_ARQUIVO, HASH, LAYOUT, INTERCAMBIO, IDENTIFICACAO, REMETENTE, DESTINATARIO,
				DATA_ARQUIVO, TRANSPORTADORA_CNPJ, TRANSPORTADORA_ID, TRANSPORTADORA_NOME, QTD_LINHAS, QTD_ERROS, ERROS, USUARIO_ID, IMPORTADO_EM)
				VALUES (:nome, :hash, :layout, :inter, :ident, :rem, :dest, :data, :tcnpj, :tid, :tnome, :qtd, :qerros, :erros, :usuario, :agora)`, {
				nome: String(arquivo.nome || '').slice(0, 150), hash: h, layout: lido.layout,
				inter: String(lido.cabecalho.intercambio || '').slice(0, 20), ident: String(lido.cabecalho.identificacao || '').slice(0, 20),
				rem: String(lido.cabecalho.remetente || '').slice(0, 35), dest: String(lido.cabecalho.destinatario || '').slice(0, 35),
				data: lido.cabecalho.data_arquivo || null, tcnpj: transp.cnpj, tid: transportadoras.get(transp.cnpj) || null,
				tnome: String(transp.nome || '').slice(0, 50), qtd: lido.linhas, qerros: lido.erros.length,
				erros: lido.erros.length ? JSON.stringify(lido.erros.slice(0, 500)) : null, usuario: usuarioId, agora: agora(),
			}, t);
			const aplicadas = [];
			for (const l of linhas) {
				if (l.situacao === 'R' || l.situacao === 'L') continue;
				const ocorrenciaId = await inserir(`INSERT IGNORE INTO ${PRI()}.ocorrencia_entrega (ARQUIVO_ID, LINHA, FILIAL, CNPJ_EMISSOR, SERIE, NUMERO_NF,
					TRANSPORTADORA_CNPJ, TRANSPORTADORA_ID, NOTA_ID, PEDIDO_ID, CODIGO, DESCRICAO, EFEITO, CODIGO_OBSERVACAO, TEXTO_LIVRE, DATA_HORA,
					SITUACAO, MENSAGEM, CT_FILIAL, CT_SERIE, CT_NUMERO, REDESPACHO_CNPJ, REDESPACHO_TEXTO, USUARIO_ID, CRIADO_EM)
					VALUES (:arquivo, :linha, :filial, :cnpj, :serie, :numero, :tcnpj, :tid, :nota, :pedido, :codigo, :descricao, :efeito, :obs, :texto, :dh,
					:situacao, :mensagem, :ctf, :cts, :ctn, :rcnpj, :rtexto, :usuario, :agora)`, {
					arquivo: arquivoId, linha: l.linha, filial: l.filial, cnpj: l.cnpj_emissor, serie: l.serie, numero: l.numero_nf,
					tcnpj: l.transportadora_cnpj, tid: l.transportadora_id, nota: l.nota ? l.nota.nota : null,
					pedido: l.nota && Number(l.nota.pedido) ? Number(l.nota.pedido) : null, codigo: l.codigo, descricao: String(l.descricao).slice(0, 100),
					efeito: l.efeito, obs: l.codigo_observacao, texto: String(l.texto_livre || '').slice(0, 255), dh: l.data_hora,
					situacao: l.situacao, mensagem: String(l.mensagem || '').slice(0, 255), ctf: l.ct_filial, cts: l.ct_serie, ctn: l.ct_numero,
					rcnpj: l.redespacho_cnpj, rtexto: l.redespacho_texto, usuario: usuarioId, agora: agora(),
				}, t);
				if (!ocorrenciaId) { l.situacao = 'R'; l.mensagem = 'Já importada em outro arquivo.'; continue; }
				l.id = ocorrenciaId;
				if (l.situacao !== 'A') continue;
				const r = await aplicar(l, l.nota, l.efeito, usuarioId, t);
				await executar(`UPDATE ${PRI()}.ocorrencia_entrega SET RASTREAMENTO_ID = :r, HISTORICO_ID = :h, APLICADO_EM = :agora WHERE ID = :id`,
					{ r: r.rastreamentoId, h: r.historicoId, agora: agora(), id: ocorrenciaId }, t);
				aplicadas.push({ ocorrenciaId, ocorrencia: l, nota: l.nota, config: l.config, ...r });
			}
			const res = resumo(linhas, lido);
			await executar(`UPDATE ${PRI()}.arquivo_ocoren SET QTD_OCORRENCIAS = :o, QTD_APLICADAS = :a, QTD_REPETIDAS = :r, QTD_PENDENTES = :p, QTD_IGNORADAS = :i WHERE ID = :id`,
				{ o: res.ocorrencias, a: res.aplicar, r: res.repetidas, p: res.pendentes, i: res.ignoradas, id: arquivoId }, t);
			return { arquivoId, layout: lido.layout, resumo: res, linhas: linhas.map(linhaPublica), erros: lido.erros, aplicadas, transportadora: transp };
		});
	} catch (erro) {
		if (erro && (erro.name === 'SequelizeUniqueConstraintError' || /Duplicate entry .*HASH/i.test(String(erro.message)))) {
			throw new ErroOcoren(409, 'Este arquivo já foi importado (outra importação do mesmo arquivo terminou antes).');
		}
		throw erro;
	}
}

// ------------------------------------------------------------------ pendentes: vincular e reprocessar

async function ocorrencia(id, transaction = null) {
	const [o] = await consultar(`SELECT ID id, ARQUIVO_ID arquivo_id, LINHA linha, FILIAL filial, CNPJ_EMISSOR cnpj_emissor, SERIE serie, NUMERO_NF numero_nf,
		TRANSPORTADORA_ID transportadora_id, NOTA_ID nota_id, PEDIDO_ID pedido_id, RASTREAMENTO_ID rastreamento_id, HISTORICO_ID historico_id,
		CODIGO codigo, DESCRICAO descricao, EFEITO efeito, CODIGO_OBSERVACAO codigo_observacao, TEXTO_LIVRE texto_livre,
		DATE_FORMAT(DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora, SITUACAO situacao, MENSAGEM mensagem
		FROM ${PRI()}.ocorrencia_entrega WHERE ID = :id`, { id: Number(id) || 0 }, transaction);
	return o || null;
}

/**
 * Refaz as contagens do arquivo (QTD_APLICADAS e QTD_PENDENTES) a partir das ocorrências dele: a ocorrência vinculada
 * ou reprocessada deixa de contar como pendente em "Arquivos importados".
 */
async function recontarArquivo(arquivoId, t) {
	if (!Number(arquivoId)) return;
	await executar(`UPDATE ${PRI()}.arquivo_ocoren SET
		QTD_APLICADAS = (SELECT COUNT(*) FROM ${PRI()}.ocorrencia_entrega x WHERE x.ARQUIVO_ID = :arquivo AND x.SITUACAO = 'A'),
		QTD_PENDENTES = (SELECT COUNT(*) FROM ${PRI()}.ocorrencia_entrega x WHERE x.ARQUIVO_ID = :arquivo AND x.SITUACAO IN ('N', 'M', 'E'))
		WHERE ID = :arquivo`, { arquivo: Number(arquivoId) }, t);
}

/** Nota como a tela mostra: número/série fiscal (ex.: 88068/1). */
const textoNota = (numero, serie) => `${numero}${String(serie || '').trim() ? `/${String(serie).trim()}` : ''}`;

/** Aplica a ocorrência pendente na nota escolhida (vínculo manual) ou achada (reprocessar). */
async function aplicarPendente(o, nota, usuarioId, t) {
	const config = await configuracao(t);
	const cfg = configDoCodigo(config, o.codigo);
	const r = await aplicar(o, nota, cfg.efeito, usuarioId, t);
	await executar(`UPDATE ${PRI()}.ocorrencia_entrega SET FILIAL = :filial, NOTA_ID = :nota, PEDIDO_ID = :pedido, SITUACAO = 'A', EFEITO = :efeito, MENSAGEM = '',
		RASTREAMENTO_ID = :r, HISTORICO_ID = :h, APLICADO_EM = :agora, USUARIO_ID = :u WHERE ID = :id`, {
		filial: Number(nota.filial), nota: nota.nota, pedido: Number(nota.pedido) || null, efeito: cfg.efeito,
		r: r.rastreamentoId, h: r.historicoId, agora: agora(), u: Number(usuarioId) || 0, id: o.id,
	}, t);
	return { ocorrenciaId: o.id, ocorrencia: o, nota, config: cfg, ...r };
}

/**
 * Vincula uma ocorrência pendente (N, M ou E) a uma nota escolhida pelo usuário. Regras: a ocorrência precisa estar
 * pendente (409 se já aplicada), a nota existir, ser própria e não cancelada, ter o mesmo número (422) e ser de empresa
 * liberada (404 — a ocorrência também).
 */
async function vincular(req, id, notaCodigo) {
	return banco.emTransacao(async (t) => {
		const o = await ocorrencia(id, t);
		if (!o || (o.filial && !(await filiais.liberada(req, o.filial)))) throw new ErroOcoren(404, 'Ocorrência não encontrada ou de empresa não liberada para você (Cadastros > Colaboradores > Liberação de filial).');
		if (o.situacao === 'A') throw new ErroOcoren(409, `Esta ocorrência já está vinculada à nota ${o.numero_nf}.`);
		const nota = await notaPorCodigo(notaCodigo, t);
		if (!nota || !(await filiais.liberada(req, nota.filial))) throw new ErroOcoren(404, 'Nota não encontrada ou de empresa não liberada para você.');
		const erros = [];
		if (nota.origem !== 'P') erros.push('A nota escolhida não é de série própria.');
		if (nota.cancelada === 'S') erros.push('A nota escolhida está cancelada.');
		if (Number(nota.numero) !== Number(o.numero_nf)) erros.push(`A nota escolhida tem o número ${nota.numero}, e a ocorrência é da nota ${o.numero_nf}.`);
		if (o.filial && Number(nota.filial) !== Number(o.filial)) erros.push('A nota escolhida é de outra empresa que a do arquivo.');
		if (erros.length) throw new ErroOcoren(422, `Não é possível vincular:<br>${erros.join('<br>')}`, { erros });
		const r = await aplicarPendente(o, nota, req.userId, t);
		await recontarArquivo(o.arquivo_id, t);
		return r;
	});
}

/**
 * Reprocessa ocorrências pendentes (casamento de novo). Devolve { aplicadas, continuam } — cada uma que continua pendente
 * vem identificada como o usuário a conhece: { id, situacao, mensagem, numero_nf, serie, nota (número/série do arquivo),
 * codigo, descricao ("NN - Descrição") }.
 */
async function reprocessar(req, ids) {
	const lista_ = [...new Set((ids || []).map((x) => Number(x)).filter((x) => x > 0))].slice(0, 500);
	return banco.emTransacao(async (t) => {
		const empresas = await empresasPorCnpj(t);
		const aplicadas = [];
		const continuam = [];
		const arquivos = new Set();
		const continua = (o, situacao) => continuam.push({
			id: o.id, situacao, mensagem: SITUACOES[situacao], numero_nf: o.numero_nf, serie: String(o.serie || '').trim(),
			nota: textoNota(o.numero_nf, o.serie), codigo: o.codigo, descricao: codigos.textoDesktop(o.codigo),
		});
		for (const id of lista_) {
			const o = await ocorrencia(id, t);
			if (!o || o.situacao === 'A') continue;
			const empresa = empresas.get(o.cnpj_emissor);
			if (!empresa) { continua(o, 'E'); continue; }
			if (!(await filiais.liberada(req, empresa.filial))) continue;
			const notas = await notasCandidatas(empresa.filial, o.numero_nf, o.serie, t);
			if (notas.length === 1) {
				aplicadas.push(await aplicarPendente({ ...o, filial: empresa.filial }, notas[0], req.userId, t));
				arquivos.add(o.arquivo_id);
			} else {
				const situacao = notas.length ? 'M' : 'N';
				await executar(`UPDATE ${PRI()}.ocorrencia_entrega SET FILIAL = :f, SITUACAO = :s WHERE ID = :id`, { f: empresa.filial, s: situacao, id }, t);
				continua(o, situacao);
			}
		}
		for (const arquivoId of arquivos) await recontarArquivo(arquivoId, t);
		return { aplicadas, continuam };
	});
}

// ------------------------------------------------------------------ entrega marcada sem arquivo (POST /expedicao/nf/:id)

// Ocorrência registrada quando a entrega é marcada sem arquivo: 01 - Entrega realizada normalmente
const CODIGO_ENTREGA_MANUAL = '01';

/** Rastreio no formato que a rota antiga devolvia (campos do model vendas/codigo_rastreamento; data vazia = null). */
async function rastreioContrato(id, transaction = null) {
	const data = (campo) => `IF(${campo} IS NULL OR ${campo} < '1900-01-01', NULL, DATE_FORMAT(${campo}, '%Y-%m-%d'))`;
	const [r] = await consultar(`SELECT CODIGO codigo, COD_ORCAMENTO cod_orcamento, COD_NF cod_nf, TRIM(COD_RASTREIO) cod_rastreio,
		${data('DATA_COLETA')} data_coleta, ${data('DATA_PREVISAO_ENTREGA')} data_previsao_entrega, ${data('DATA_ENTREGA')} data_entrega,
		${data('DATA_CADASTRO')} data_cadastro, CAST(OBSERVACOES AS CHAR) observacoes, VALOR_DECLARADO valor_declarado
		FROM ${PRI()}.codigo_rastreamento WHERE CODIGO = :id`, { id: Number(id) || 0 }, transaction);
	return r || null;
}

/**
 * Marca a nota como entregue agora, sem arquivo (decisão 16: a rota antiga POST /expedicao/nf/:id usa a mesma rotina das
 * ocorrências de entrega). Registra a ocorrência 01 com a data/hora atual pelo `aplicar`: DATA_ENTREGA só se vazia (a
 * coleta não é tocada), previsão e código de rastreio vazios preenchidos, histórico do rastreio com ORIGEM_ACAO = API e
 * pendências das integrações. Nota já entregue: nada é gravado (jaEntregue). Regras da nota iguais às do vínculo manual:
 * existir e ser de empresa liberada (404), própria e não cancelada (422).
 * Devolve o resultado do `aplicar` + { nota, ocorrencia, config, jaEntregue, rastreio (formato da rota antiga) }.
 */
async function registrarEntrega(req, notaCodigo) {
	return banco.emTransacao(async (t) => {
		const nota = await notaPorCodigo(notaCodigo, t);
		if (!nota || !(await filiais.liberada(req, nota.filial))) throw new ErroOcoren(404, 'Nota não encontrada ou de empresa não liberada para você (Cadastros > Colaboradores > Liberação de filial).');
		const erros = [];
		if (nota.origem !== 'P') erros.push('A nota não é de série própria.');
		if (nota.cancelada === 'S') erros.push('A nota está cancelada.');
		if (erros.length) throw new ErroOcoren(422, `Não é possível marcar a entrega:<br>${erros.join('<br>')}`, { erros });
		const o = { codigo: CODIGO_ENTREGA_MANUAL, data_hora: agora(), numero_nf: nota.numero, texto_livre: '' };
		const config = configDoCodigo(await configuracao(t), o.codigo);
		const atual = await rastreioDaNota(nota.nota, t);
		if (atual && atual.entrega) {
			return { nota, ocorrencia: o, config, jaEntregue: true, mudou: false, rastreamentoId: atual.codigo, historicoId: null, integracoes: [],
				rastreio: await rastreioContrato(atual.codigo, t) };
		}
		// A rota existe para marcar a entrega: o efeito é sempre ENTREGUE, qualquer que seja o configurado para o 01
		const r = await aplicar(o, nota, 'ENTREGUE', req.userId, t, 'API');
		return { nota, ocorrencia: o, config, jaEntregue: false, ...r, rastreio: await rastreioContrato(r.rastreamentoId, t) };
	});
}

module.exports = {
	SITUACOES, configuracao, configDoCodigo, gravarCodigo, analisar, previa, importar, aplicar, vincular, reprocessar, avisar,
	ocorrencia, notaPorCodigo, serieIgual, textoNota, hash, ErroOcoren, registrarEntrega, CODIGO_ENTREGA_MANUAL, previsaoDoPedido, rastreioDaNota,
};
