/*
 * Geração das etiquetas: modelo + documentos → PDF, com o histórico das emissões (xlog.etiqueta_emissao).
 * Usado por POST /etiquetas/gerar e /etiquetas/previa (controllers/geral/etiquetas.js). Erros de regra saem como
 * { status, message } (404 documento/modelo não encontrado ou de empresa não liberada, 422 dados inválidos).
 */
const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const xlog = require('../../databases/sq_xlog');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const layoutSvc = require('./layout');
const variaveis = require('./variaveis');
const expansao = require('./expansao');
const dados = require('./dados');
const operacionais = require('./dados_operacionais');
const modelos = require('./modelos');
const { gerarPdf } = require('./pdf');

const MAX_DOCUMENTOS = 500;
// Malas diretas: uma etiqueta por cliente, veículo ou linha de produto, grade ou série/lote, então cabe até o limite de etiquetas por geração
const MAX_POR_ORIGEM = Object.fromEntries(['CLIENTE', 'PRODUTO', 'GRADE', 'SERIE_LOTE', 'VEICULO'].map((origem) => [origem, expansao.LIMITE_ETIQUETAS]));
// Origens em que o mesmo registro pode vir em várias linhas (o produto em outra unidade, tabela, série/lote ou documento)
const POR_LINHA = ['PRODUTO', 'GRADE', 'SERIE_LOTE'];
const NOME_DOCUMENTOS = { CLIENTE: 'clientes', PRODUTO: 'linhas de produtos', GRADE: 'linhas de grades', SERIE_LOTE: 'linhas de séries/lotes', VEICULO: 'veículos' };
const maxDocumentos = (origem) => MAX_POR_ORIGEM[origem] || MAX_DOCUMENTOS;
// Nome do registro nas mensagens de "não encontrado"
const NOME_REGISTRO = {
	FATURAMENTO: ['Nota', 'Notas', 'encontrada', 'encontradas'], ENDERECO: ['Endereço', 'Endereços', 'encontrado', 'encontrados'],
	CLIENTE: ['Cliente', 'Clientes', 'encontrado', 'encontrados'], CLIENTE_SOCIOS: ['Sócio', 'Sócios', 'encontrado', 'encontrados'],
	PRODUTO: ['Produto da linha', 'Produtos das linhas', 'encontrado', 'encontrados'], GRADE: ['Grade da linha', 'Grades das linhas', 'encontrada', 'encontradas'],
	SERIE_LOTE: ['Série/lote da linha', 'Séries/lotes das linhas', 'encontrada', 'encontradas'], VEICULO: ['Veículo', 'Veículos', 'encontrado', 'encontrados'],
	ORDEM_SERVICO: ['Ordem de serviço', 'Ordens de serviço', 'encontrada', 'encontradas'], RECEBIMENTO: ['Título', 'Títulos', 'encontrado', 'encontrados'],
	ENTRADA: ['Entrada', 'Entradas', 'encontrada', 'encontradas'], APONTAMENTO: ['Apontamento', 'Apontamentos', 'encontrado', 'encontrados'],
	ORDEM_PRODUCAO: ['Ordem de produção', 'Ordens de produção', 'encontrada', 'encontradas'],
};
const ENDERECOS_MALA = ['PRINCIPAL', 'COBRANCA', 'ENTREGA'];
const TIPOS_MALA = ['CLIENTES', 'SOCIOS'];
const erro = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

/** Chaves de variável usadas no layout. */
function usadasNoLayout(layout) {
	const lista = new Set();
	for (const e of (layout && layout.elementos) || []) for (const c of layoutSvc.chavesDoElemento(e)) lista.add(c);
	return lista;
}

const decodificar = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
/** "A, B, C e mais 12" (até 15 nomes na mensagem). */
const listaCurta = (nomes, max = 15) => (nomes.length > max ? `${nomes.slice(0, max).join(', ')} e mais ${nomes.length - max}` : nomes.join(', '));

/**
 * Lista de registros da tela normalizada: [{ id, copias, volumes, itens, caixas }], sem repetir o id. Com `porLinha`
 * (malas diretas de produtos, grades e séries/lotes) o id pode repetir e cada registro ganha a `linha` (1, 2, 3…), que identifica o documento.
 */
function registrosDoCorpo(corpo, { porLinha = false } = {}) {
	const lista = Array.isArray(corpo.registros) ? corpo.registros : String(corpo.ids || '').split(',').filter(Boolean).map((id) => ({ id }));
	const vistos = new Set();
	const saida = [];
	for (const r of lista) {
		const id = decodificar(typeof r === 'object' ? r.id : r);
		if (!id || (!porLinha && vistos.has(id))) continue;
		vistos.add(id);
		saida.push({ ...(typeof r === 'object' ? r : {}), id, ...(porLinha ? { linha: saida.length + 1 } : {}) });
	}
	return saida;
}
/** Chave do registro na geração: a linha (origens por linha) ou o id. */
const chaveDoRegistro = (r) => r.linha ?? r.id;

const CHAVE_DANFE = 'DANFE_SIMPLIFICADO_ETIQUETA';

/**
 * DANFE simplificado (modelo pronto do sistema): só para NF-e com chave de acesso e não cancelada — sem isso a etiqueta
 * não vale como documento auxiliar. Nos demais modelos de faturamento a nota cancelada ou sem chave só gera aviso.
 * Devolve null (pode gerar) ou { message, bloqueadas: [rótulos] }.
 */
function bloqueioDanfe(modelo, documentos) {
	if (!modelo || modelo.chave_sistema !== CHAVE_DANFE) return null;
	const canceladas = documentos.filter((d) => d.cancelada).map((d) => d.rotulo);
	const semChave = documentos.filter((d) => !d.cancelada && !d.temChave).map((d) => d.rotulo);
	if (!canceladas.length && !semChave.length) return null;
	const partes = [];
	if (canceladas.length) partes.push(`cancelada${canceladas.length > 1 ? 's' : ''}: ${canceladas.join(', ')}`);
	if (semChave.length) partes.push(`sem chave de acesso (NF-e não transmitida): ${semChave.join(', ')}`);
	return {
		message: `O DANFE simplificado só pode ser impresso para NF-e autorizada. Notas ${partes.join('; ')}. Desmarque essas notas ou use outro modelo de etiqueta.`,
		bloqueadas: [...canceladas, ...semChave],
	};
}

/** Documentos da origem (só das empresas liberadas). */
async function carregar(req, origem, ids, { usadas, podeCusto, setor, registros, incluirFaturadas, malaDireta = {}, filial }) {
	if (origem === 'PEDIDO') return dados.pedidos(req, ids, { usadas, podeCusto, setor });
	if (origem === 'FATURAMENTO') return dados.notas(req, ids, { usadas, podeCusto });
	if (origem === 'CAIXA') {
		const caixasPorPedido = Object.fromEntries(registros.filter((r) => Array.isArray(r.caixas) && r.caixas.length).map((r) => [r.id, r.caixas.map(decodificar)]));
		return dados.caixas(req, ids, { usadas, caixasPorPedido, incluirFaturadas });
	}
	if (origem === 'ENDERECO') return dados.enderecos(req, ids);
	if (origem === 'CLIENTE') return dados.clientes(req, ids, { registros, ...malaDireta });
	if (origem === 'PRODUTO') return dados.produtos(req, ids, { registros, podeCusto, setor: Number(setor) || 0, filial });
	if (origem === 'GRADE') return dados.grades(req, ids, { registros, podeCusto, filial });
	if (origem === 'SERIE_LOTE') return dados.seriesLotes(req, ids, { registros, podeCusto, setor: Number(setor) || 0, filial });
	if (origem === 'VEICULO') return dados.veiculos(req, ids, { filial });
	if (operacionais.CARREGAR[origem]) return operacionais.CARREGAR[origem](req, ids);
	throw erro(422, 'Origem inválida');
}

/** Modelo pedido (id) ou o padrão da origem; confere se existe, se está ativo e se a empresa dele está liberada. */
async function modeloDaGeracao(req, corpo, filialPadrao) {
	let modelo;
	if (corpo.modelo_id) modelo = await modelos.ler(decodificar(corpo.modelo_id));
	else if (corpo.origem) modelo = await modelos.padraoDaOrigem(String(corpo.origem).toUpperCase(), filialPadrao);
	else throw erro(422, 'Escolha o modelo de etiqueta');
	if (!modelo) throw erro(404, corpo.modelo_id ? 'Modelo de etiqueta não encontrado.' : 'Esta origem ainda não tem modelo padrão: escolha o modelo.');
	if (modelo.filial && !(await filiais.liberada(req, modelo.filial))) throw erro(404, 'Modelo de etiqueta não encontrado.');
	if (corpo.origem && String(corpo.origem).toUpperCase() !== modelo.origem) throw erro(422, `O modelo "${modelo.nome}" é de ${variaveis.ORIGENS[modelo.origem].rotulo.toLowerCase()}, não de ${(variaveis.ORIGENS[String(corpo.origem).toUpperCase()] || {}).rotulo || corpo.origem}.`);
	return modelo;
}

async function logosDasFiliais(layout, documentos) {
	const usaLogo = (layout.elementos || []).some((e) => e.tipo === 'imagem' && e.origem !== 'arquivo');
	if (!usaLogo) return {};
	const logos = {};
	for (const f of [...new Set(documentos.map((d) => d.filial))]) logos[f] = await dados.logoEmpresa(f);
	return logos;
}

/**
 * Opções da mala direta (origem CLIENTE): corpo.mala_direta = { endereco: PRINCIPAL | COBRANCA | ENTREGA, tipo: CLIENTES |
 * SOCIOS } e corpo.filial (empresa das variáveis empresa.*; sem ela, a do modelo ou a primeira liberada).
 */
function opcoesMalaDireta(corpo, modelo) {
	const m = corpo.mala_direta || {};
	const endereco = String(m.endereco || 'PRINCIPAL').toUpperCase();
	const tipo = String(m.tipo || 'CLIENTES').toUpperCase();
	if (!ENDERECOS_MALA.includes(endereco)) throw erro(422, `Endereço inválido: use ${ENDERECOS_MALA.join(', ')}`);
	if (!TIPOS_MALA.includes(tipo)) throw erro(422, `Tipo inválido: use ${TIPOS_MALA.join(' ou ')}`);
	return { endereco, tipo, filial: decodificar(corpo.filial) || modelo.filial || 0 };
}

/**
 * Gera o PDF. corpo: { modelo_id | origem (padrão), registros: [{ id, copias, volumes, itens: [{ seq, copias, volumes }],
 * caixas: [ids] }] (ou ids: '1,2'), copias, posicao_inicial, extras: { texto1..3 }, setor, incluir_faturadas, simular }.
 * opcoes: { registrarEmissao (padrão true), usuario: apelido, limite, layoutAvulso: { midia, layout, origem, unidade } (prévia) }.
 */
async function gerar(req, corpo = {}, opcoes = {}) {
	let registros = registrosDoCorpo(corpo, { porLinha: POR_LINHA.includes(String(corpo.origem || '').toUpperCase()) });
	if (!registros.length) throw erro(422, 'Escolha ao menos um documento');
	// Antes de ler o modelo: o limite da origem informada ou o teto geral (o do modelo é conferido logo abaixo)
	const teto = corpo.origem ? maxDocumentos(String(corpo.origem).toUpperCase()) : Math.max(MAX_DOCUMENTOS, ...Object.values(MAX_POR_ORIGEM));
	if (registros.length > teto) throw erro(422, `No máximo ${teto} documentos por geração`);

	const modelo = opcoes.layoutAvulso || await modeloDaGeracao(req, corpo, corpo.filial);
	if (!opcoes.layoutAvulso && modelo.ativo !== 'S') throw erro(422, `O modelo "${modelo.nome}" está inativo.`);
	const origem = modelo.origem;
	if (POR_LINHA.includes(origem) && !registros.some((r) => r.linha)) registros = registrosDoCorpo(corpo, { porLinha: true });
	if (registros.length > maxDocumentos(origem)) throw erro(422, `No máximo ${maxDocumentos(origem)} ${NOME_DOCUMENTOS[origem] || 'documentos'} por geração`);
	const malaDireta = origem === 'CLIENTE' ? opcoesMalaDireta(corpo, modelo) : undefined;
	const usadas = usadasNoLayout(modelo.layout);
	if (['ITEM', 'QUANTIDADE'].includes(modelo.unidade)) usadas.add('*itens');
	const avisos = new Set();
	const restritas = [...usadas].map((c) => variaveis.variavel(origem, c)).filter((v) => v && v.permissao);
	let podeCusto = true;
	if (restritas.length) {
		podeCusto = await helper.verificarPermissao('009.11', req.userId);
		if (!podeCusto) avisos.add('Custos em branco: falta a permissão "Visualizar custos" (009.11) em Cadastros > Colaboradores > Permissões de Acesso > Aba Venda e Faturamento > Cadastros > Produtos > 009 - Cadastro.');
	}

	const ids = registros.map(chaveDoRegistro);
	const filialMala = decodificar(corpo.filial) || modelo.filial || 0;
	let documentos = await carregar(req, origem, ids, { usadas, podeCusto, setor: corpo.setor, registros, incluirFaturadas: corpo.incluir_faturadas === true || corpo.incluir_faturadas === 'S', malaDireta, filial: filialMala });
	const achados = new Set(documentos.map((d) => d.id));
	const faltam = ids.filter((id) => !achados.has(id));
	if (faltam.length) {
		const [um, varios, achado, achados2] = NOME_REGISTRO[origem === 'CLIENTE' && malaDireta.tipo === 'SOCIOS' ? 'CLIENTE_SOCIOS' : origem] || ['Pedido', 'Pedidos', 'encontrado', 'encontrados'];
		throw erro(404, `${faltam.length === 1 ? `${um} não ${achado}` : `${varios} não ${achados2}`} (ou de empresa não liberada para você): ${faltam.join(', ')}.`, { faltam });
	}
	if (origem === 'ENDERECO') {
		// Endereço inativo não é impresso (decisão 7 do endereçamento: some do QR Code e das buscas)
		const inativos = documentos.filter((d) => d.inativo);
		const nomes = listaCurta(inativos.map((d) => d.rotulo.replace(/^Endereço /, '')));
		if (inativos.length === documentos.length) throw erro(422, `Nenhum endereço ativo para imprimir: ${nomes} ${inativos.length === 1 ? 'está inativo' : 'estão inativos'}. Ative o endereço para imprimir a etiqueta.`, { inativos: inativos.map((d) => d.id) });
		if (inativos.length) {
			avisos.add(`${inativos.length} endereço${inativos.length === 1 ? ' inativo não foi impresso' : 's inativos não foram impressos'}: ${nomes}.`);
			documentos = documentos.filter((d) => !d.inativo);
		}
	}
	if (modelo.filial) {
		const outras = documentos.filter((d) => Number(d.filial) !== Number(modelo.filial));
		if (outras.length) throw erro(422, `O modelo "${modelo.nome}" é só da empresa ${modelo.filial}: ${outras.map((d) => d.rotulo).join(', ')} são de outra empresa.`);
	}
	if (origem === 'FATURAMENTO') {
		const bloqueio = bloqueioDanfe(modelo, documentos);
		if (bloqueio) throw erro(422, bloqueio.message, { bloqueadas: bloqueio.bloqueadas });
		for (const d of documentos) {
			if (d.cancelada) avisos.add(`${d.rotulo} está cancelada.`);
			if (usadas.has('nota.chave') && !d.temChave) avisos.add(`${d.rotulo} ainda não tem chave de acesso (NF-e não transmitida).`);
		}
	}
	if (origem === 'CAIXA') {
		const semCaixa = documentos.filter((d) => d.semCaixa).map((d) => d.rotulo);
		if (semCaixa.length) throw erro(422, `Sem caixas da separação: ${semCaixa.join(', ')}`);
	}

	const pedido = {
		copias: corpo.copias,
		// expansao casa registro e documento pelo id: nas origens por linha, o id do documento é a linha
		registros: origem === 'CAIXA' ? registros.map(({ volumes, ...r }) => r) : registros.map((r) => ({ ...r, id: chaveDoRegistro(r) })),
	};
	const exp = expansao.expandir({ unidade: modelo.unidade, volumesProduto: modelo.volumes_produto === 'S', documentos, pedido, limite: opcoes.limite || expansao.LIMITE_ETIQUETAS });
	if (exp.problemas.length) throw erro(422, exp.problemas.join('; '), { sem_volume: exp.semVolume });

	const porPagina = modelo.midia.colunas * modelo.midia.linhas;
	const posicao = corpo.posicao_inicial === undefined || corpo.posicao_inicial === '' ? 1 : Number(corpo.posicao_inicial);
	if (!Number.isInteger(posicao) || posicao < 1 || posicao > porPagina) throw erro(422, `Posição inicial entre 1 e ${porPagina}`);

	const base = { ...dados.geral(new Date(), opcoes.usuario), ...dados.extras(corpo.extras) };
	const etiquetas = exp.etiquetas.map((v) => ({ ...base, ...v }));
	const resumo = { total: exp.total, por_documento: exp.porDocumento, paginas: Math.ceil((exp.total + posicao - 1) / porPagina), avisos: [...avisos] };
	if (corpo.simular === true || corpo.simular === 'S') return { simulado: true, modelo, ...resumo };

	const pdf = await gerarPdf({
		midia: modelo.midia, layout: modelo.layout, etiquetas, posicaoInicial: posicao,
		ajuste: { x: modelo.ajuste_x, y: modelo.ajuste_y }, imagens: { logos: await logosDasFiliais(modelo.layout, documentos) },
		titulo: `Etiquetas - ${modelo.nome}`,
	});
	pdf.avisos.forEach((a) => avisos.add(a));

	const geracao = crypto.randomBytes(8).toString('hex');
	if (opcoes.registrarEmissao !== false) {
		await registrarEmissao(req, { geracao, modelo, documentos, registros, porDocumento: exp.porDocumento, posicao, apelido: opcoes.usuario });
		if (modelo.chave_sistema === CHAVE_DANFE) await marcarDanfeImpresso(documentos.filter((d) => exp.porDocumento[d.id] > 0).map((d) => d.id));
	}
	return { modelo, buffer: pdf.buffer, paginas: pdf.paginas, total: exp.total, por_documento: exp.porDocumento, avisos: [...avisos], geracao };
}

/** Notas com o DANFE simplificado impresso (filtro da mala direta de faturamentos); falha aqui não impede a entrega do PDF. */
async function marcarDanfeImpresso(notas) {
	if (!notas.length) return;
	try {
		await principal.query(`UPDATE ${bancoEmpresa.banco('principal')}.cad_nf SET DANFE_SIMPLIFICADA_IMPRESSA = 'S' WHERE CODIGO IN (:notas) AND IFNULL(DANFE_SIMPLIFICADA_IMPRESSA, 'N') <> 'S'`,
			{ replacements: { notas }, type: QueryTypes.UPDATE });
	} catch (e) {
		console.error('etiquetas: DANFE simplificado impresso não marcado:', e.message);
	}
}

function detalheDoRegistro(r) {
	const partes = [];
	if (r.copias !== undefined) partes.push(`cópias ${r.copias}`);
	if (r.volumes !== undefined) partes.push(`volumes ${r.volumes}`);
	if (Array.isArray(r.itens)) partes.push(`itens ${r.itens.map((i) => `${i.seq}${i.copias !== undefined ? `×${i.copias}` : ''}`).join(',')}`);
	if (Array.isArray(r.caixas)) partes.push(`caixas ${r.caixas.join(',')}`);
	if (r.linha) partes.push(`linha ${r.linha}`);
	if (r.documento && typeof r.documento === 'object' && r.documento.origem) partes.push(`${String(r.documento.origem).toLowerCase()} item ${Number(r.documento.item) || 0}`);
	return partes.join('; ').slice(0, 500);
}

/** Uma linha por documento em xlog.etiqueta_emissao; falha no histórico não impede a entrega do PDF. */
async function registrarEmissao(req, { geracao, modelo, documentos, registros, porDocumento, posicao, apelido }) {
	try {
		const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '';
		const linhas = documentos.map((d) => {
			const r = registros.find((x) => chaveDoRegistro(x) === d.id) || {};
			return [geracao, modelos.agora(), Number(req.userId) || 0, String(apelido || '').slice(0, 20), ip.replace(/^::ffff:/, '').slice(0, 45), modelo.id || null, String(modelo.nome || '').slice(0, 100),
				modelo.origem, d.registroId ?? d.id, d.filial || null, porDocumento[d.id] || 0, 'PDF', posicao, detalheDoRegistro(r)];
		});
		if (!linhas.length) return;
		await xlog.query(`INSERT INTO ${bancoEmpresa.banco('xlog')}.etiqueta_emissao
			(GERACAO, DATA_HORA, USUARIO_ID, APELIDO, IP, MODELO_ID, MODELO_NOME, ORIGEM, REGISTRO_ID, FILIAL, QTD_ETIQUETAS, FORMATO, POSICAO_INICIAL, DETALHE)
			VALUES ${linhas.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`, { replacements: linhas.flat(), type: QueryTypes.INSERT });
	} catch (e) {
		console.error('etiquetas: histórico da emissão não gravado:', e.message);
	}
}

/** Histórico das emissões dos documentos (mais recentes primeiro). */
async function emissoes(req, origem, ids, limite = 200) {
	const lista = (ids || []).map(decodificar).filter(Boolean);
	const cond = [];
	const r = { origem, limite: Math.min(Math.max(Number(limite) || 200, 1), 1000) };
	if (lista.length) { cond.push('REGISTRO_ID IN (:ids)'); r.ids = lista; }
	const linhas = await xlog.query(`SELECT ID id, GERACAO geracao, DATE_FORMAT(DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora, USUARIO_ID usuario_id, APELIDO usuario, MODELO_ID modelo_id,
			MODELO_NOME modelo_nome, ORIGEM origem, REGISTRO_ID registro_id, FILIAL filial, QTD_ETIQUETAS quantidade, FORMATO formato, POSICAO_INICIAL posicao_inicial, DETALHE detalhe
		FROM ${bancoEmpresa.banco('xlog')}.etiqueta_emissao WHERE ORIGEM = :origem${cond.length ? ` AND ${cond.join(' AND ')}` : ''}${await filiais.condicao(req, 'COALESCE(FILIAL, 0)')}
		ORDER BY ID DESC LIMIT :limite`, { replacements: r, type: QueryTypes.SELECT });
	return linhas;
}

module.exports = { gerar, emissoes, usadasNoLayout, registrosDoCorpo, chaveDoRegistro, carregar, bloqueioDanfe, opcoesMalaDireta, maxDocumentos, erro, MAX_DOCUMENTOS, CHAVE_DANFE };
