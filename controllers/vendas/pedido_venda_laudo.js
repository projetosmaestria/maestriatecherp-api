const fs = require('fs');
const formidable = require('formidable');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const laudos = require('../../services/vendas/laudo_tecnico');
const { registroDaRota, ehPedido, nomeRegistro, mensagemPermissao } = require('./pedido_venda_acoes');
const { PERMISSAO, LOG, pode, semPermissao, entidade, paraLatin1, numero, arred } = require('./pedido_venda').interno;

/*
 * Laudo técnico e janelas de produtos e serviços das listagens de Vendas (menu "Mais ações" e prévia), como o menu de
 * contexto da consulta de orçamentos/OS/pedidos do SAX desktop (VENDAS/ORCAMENTOS.pas):
 *
 *   GET    /pedidos_venda/:id/laudo                     017.44  laudo (técnico, data, hora, descrição) e fotos;
 *                                                              ?impressao=1 exige também 017.46 e traz a empresa do registro
 *   PUT    /pedidos_venda/:id/laudo                     017.45  grava o laudo { tecnico, data, hora, descricao }
 *   POST   /pedidos_venda/:id/laudo/fotos               017.45  inclui uma foto (multipart, campo "foto")
 *   PUT    /pedidos_venda/:id/laudo/fotos/ordem         017.45  nova ordem { ordem: [códigos] }
 *   PUT    /pedidos_venda/:id/laudo/fotos/:foto         017.45  descrição da foto { descricao }
 *   DELETE /pedidos_venda/:id/laudo/fotos/:foto         017.45  remove a foto
 *   GET    /pedidos_venda/:id/laudo/fotos/:foto/imagem  017.44  imagem (aceita ?largura=; exige o token, como as demais)
 *   GET    /pedidos_venda/:id/itens?tipo=produtos|servicos      todos os produtos ou serviços do registro
 *
 * Permissões como no desktop: "Produtos do orçamento/da O.S." 017.17 enquanto em aberto e 019.11 ("Serviços do
 * contrato/pedido") nos que já são pedido; "Serviços da O.S./do pedido" sempre 019.11. O laudo (017.44 ver, 017.45
 * gravar, 017.46 relatório) vale para qualquer registro, como no desktop, mas as telas o oferecem nas ordens de
 * serviço e nos pedidos que vieram de OS. Todas respondem 404 para registro não visível ao usuário e exigem a consulta
 * da tela do registro (registroDaRota).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const CAMINHO_017 = PERMISSAO.novo.caminho;
const CAMINHO_019 = PERMISSAO.estornar.caminho;
const LAUDO = {
	ver: { codigo: '017.44', nome: 'Ver Laudo Técnico', caminho: CAMINHO_017 },
	gravar: { codigo: '017.45', nome: 'Gravar Laudo Técnico', caminho: CAMINHO_017 },
	imprimir: { codigo: '017.46', nome: 'Visualizar relatório Laudo Técnico', caminho: CAMINHO_017 },
};
const ITENS = {
	produtos_aberto: { codigo: '017.17', nome: 'Produtos do Contrato/Orçamento/O.S.', caminho: CAMINHO_017 },
	itens_pedido: { codigo: '019.11', nome: 'Serviços do Contrato/Pedido', caminho: CAMINHO_019 },
};
const TAMANHO_MAX_FOTO = 5 * 1024 * 1024;
const LIMITE_ESTOQUE = 60;
const ROTULOS = { tecnico: 'Técnico do laudo', data: 'Data do laudo', hora: 'Hora do laudo', descricao: 'Descrição do laudo', foto: 'Fotos do laudo' };

const doRegistro = (r) => (nomeRegistro(r).startsWith('ordem') ? 'da' : 'do');

function responderErro(res, erro, contexto) {
	if (erro instanceof laudos.ErroLaudo) return res.status(erro.status).json({ message: erro.message, erros: erro.erros || [erro.message] });
	console.error(`Laudo técnico: erro ao ${contexto}:`, erro);
	if (!res.headersSent) res.status(500).json({ message: `Erro ao ${contexto}. Nada foi gravado.` });
}

/** Registro da rota com a permissão pedida; senão responde e devolve null. */
async function registroCom(req, res, permissao, acao) {
	const r = await registroDaRota(req, res);
	if (!r) return null;
	if (!(await pode(permissao, req))) { semPermissao(res, acao, permissao); return null; }
	return r;
}

const textoLaudo = (l) => (l ? {
	tecnico: l.tecnico ? `${l.tecnico} - ${l.tecnico_nome}` : '', data: l.data ? l.data.split('-').reverse().join('/') : '', hora: l.hora || '', descricao: l.descricao,
} : null);

async function registrarLog(req, r, antes, depois) {
	await auditoria.registrar(req, {
		...LOG, rotulos: { ...LOG.rotulos, ...ROTULOS }, entidade: entidade(r), registroId: r.codigo, acao: 'A', antes, depois, descricao: `nº ${r.codigo} - laudo técnico`,
	});
}

/** GET /pedidos_venda/:id/laudo */
module.exports.ler = async function (req, res) {
	try {
		const r = await registroCom(req, res, LAUDO.ver, 'ver o laudo técnico');
		if (!r) return;
		// ?impressao=1: dados do relatório do laudo (017.46), com a empresa do registro para o cabeçalho
		const impressao = String(req.query.impressao || '') === '1';
		if (impressao && !(await pode(LAUDO.imprimir, req))) return semPermissao(res, 'visualizar o relatório do laudo técnico', LAUDO.imprimir);
		const [laudo, fotos, situacao, [cab], podeGravar, podeImprimir] = await Promise.all([
			laudos.ler(r.codigo), laudos.fotos(r.codigo), laudos.situacaoFotos(),
			consultar(`
				SELECT c.CODIGO codigo, c.TIPO tipo, c.FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa,
				       c.CLIENTE cliente_codigo, TRIM(cl.NOME) cliente_nome, TRIM(cl.CPF) cliente_documento, TRIM(c.CONTATO) contato,
				       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data_cadastro,
				       c.TECNICO_EXECUCAO_OS_ID tecnico_execucao, COALESCE(NULLIF(TRIM(te.NOME), ''), TRIM(te.APELIDO)) tecnico_execucao_nome
				  FROM ${PRI()}.cad_orca c
				  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
				  LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
				  LEFT JOIN ${PUB()}.cad_vend te ON te.CODIGO = c.TECNICO_EXECUCAO_OS_ID AND c.TECNICO_EXECUCAO_OS_ID > 0
				 WHERE c.CODIGO = :codigo`, { codigo: r.codigo }),
			pode(LAUDO.gravar, req), pode(LAUDO.imprimir, req),
		]);
		const [empresa] = impressao ? await consultar(`
			SELECT FILIAL codigo, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) inscricao,
			       TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade,
			       TRIM(ESTADO) estado, TRIM(CEP) cep, TRIM(TELEFONE) telefone, TRIM(EMAIL) email
			  FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial: Number(r.filial) || 0 }) : [];
		res.json({
			...(impressao ? { empresa: empresa ? { ...empresa, codigo: Number(empresa.codigo) } : null } : {}),
			registro: { ...cab, entidade: entidade(r), situacao: r.situacao, tecnico_execucao: Number(cab.tecnico_execucao) || null },
			laudo, fotos, situacao_fotos: situacao, descricao_foto_max: laudos.DESCRICAO_FOTO_MAX,
			permissoes: { gravar: podeGravar, imprimir: podeImprimir },
			avisos: {
				gravar: podeGravar ? '' : mensagemPermissao('gravar o laudo técnico', LAUDO.gravar),
				imprimir: podeImprimir ? '' : mensagemPermissao('visualizar o relatório do laudo técnico', LAUDO.imprimir),
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar o laudo técnico');
	}
};

/** PUT /pedidos_venda/:id/laudo { tecnico, data, hora, descricao } */
module.exports.gravar = async function (req, res) {
	try {
		const r = await registroCom(req, res, LAUDO.gravar, 'gravar o laudo técnico');
		if (!r) return;
		const { antes, depois } = await laudos.gravar(r, req.body || {}, paraLatin1);
		await registrarLog(req, r, textoLaudo(antes) || { tecnico: '', data: '', hora: '', descricao: '' }, textoLaudo(depois));
		res.json({ message: `O laudo técnico ${doRegistro(r)} ${nomeRegistro(r)} foi gravado.`, laudo: depois });
	} catch (erro) {
		responderErro(res, erro, 'gravar o laudo técnico');
	}
};

/** GET /pedidos_venda/:id/laudo/fotos/:foto/imagem */
module.exports.imagem = async function (req, res) {
	try {
		const r = await registroCom(req, res, LAUDO.ver, 'ver o laudo técnico');
		if (!r) return;
		const imagem = await laudos.imagem(r.codigo, Number(req.params.foto) || 0);
		if (!imagem) return res.status(404).json({ message: 'Foto não encontrada ou sem imagem.' });
		return await require('../../services/compras/produto_miniatura').responder(req, res, imagem);
	} catch (erro) {
		console.error('Laudo técnico: foto:', erro);
		if (!res.headersSent) res.status(500).end();
	}
};

/** POST /pedidos_venda/:id/laudo/fotos (multipart, campo "foto") */
module.exports.fotoEnviar = async function (req, res) {
	let r;
	try {
		r = await registroCom(req, res, LAUDO.gravar, 'gravar o laudo técnico');
	} catch (erro) {
		return responderErro(res, erro, 'incluir a foto');
	}
	if (!r) return;
	const form = new formidable.IncomingForm({ maxFileSize: TAMANHO_MAX_FOTO });
	form.parse(req, async (erroForm, campos, arquivos) => {
		const arquivo = arquivos && (arquivos.foto || Object.values(arquivos)[0]);
		const enviado = Array.isArray(arquivo) ? arquivo[0] : arquivo;
		try {
			if (erroForm) return res.status(422).json({ message: 'A foto deve ter até 5 MB.' });
			if (!enviado) return res.status(422).json({ message: 'Escolha a foto.' });
			const resultado = await laudos.enviarFoto(r.codigo, { buffer: fs.readFileSync(enviado.filepath), nome: enviado.originalFilename });
			await registrarLog(req, r, { foto: '' }, { foto: `incluída: ${resultado.foto ? resultado.foto.descricao : ''}` });
			res.json({ data: resultado.lista });
		} catch (erro) {
			responderErro(res, erro, 'incluir a foto');
		} finally {
			if (enviado && enviado.filepath) fs.unlink(enviado.filepath, () => {});
		}
	});
};

/** PUT /pedidos_venda/:id/laudo/fotos/:foto { descricao } */
module.exports.fotoAlterar = async function (req, res) {
	try {
		const r = await registroCom(req, res, LAUDO.gravar, 'gravar o laudo técnico');
		if (!r) return;
		const resultado = await laudos.alterarFoto(r.codigo, Number(req.params.foto) || 0, (req.body || {}).descricao);
		await registrarLog(req, r, { foto: `${resultado.antes.seq}: ${resultado.antes.descricao}` }, { foto: `${resultado.depois.seq}: ${resultado.depois.descricao}` });
		res.json({ data: resultado.lista });
	} catch (erro) {
		responderErro(res, erro, 'alterar a foto');
	}
};

/** PUT /pedidos_venda/:id/laudo/fotos/ordem { ordem } */
module.exports.fotoOrdenar = async function (req, res) {
	try {
		const r = await registroCom(req, res, LAUDO.gravar, 'gravar o laudo técnico');
		if (!r) return;
		const resultado = await laudos.ordenarFotos(r.codigo, (req.body || {}).ordem);
		await registrarLog(req, r, { foto: '' }, { foto: `nova ordem: ${resultado.lista.map((f) => f.descricao).join(', ')}` });
		res.json({ data: resultado.lista });
	} catch (erro) {
		responderErro(res, erro, 'ordenar as fotos');
	}
};

/** DELETE /pedidos_venda/:id/laudo/fotos/:foto */
module.exports.fotoRemover = async function (req, res) {
	try {
		const r = await registroCom(req, res, LAUDO.gravar, 'gravar o laudo técnico');
		if (!r) return;
		const resultado = await laudos.removerFoto(r.codigo, Number(req.params.foto) || 0);
		await registrarLog(req, r, { foto: `removida: ${resultado.foto.descricao}` }, { foto: '' });
		res.json({ data: resultado.lista });
	} catch (erro) {
		responderErro(res, erro, 'remover a foto');
	}
};

/** Permissão da janela de itens, como o desktop. */
function permissaoItens(r, tipo) {
	if (tipo === 'servicos') return ITENS.itens_pedido;
	return ehPedido(r) ? ITENS.itens_pedido : ITENS.produtos_aberto;
}
module.exports.permissaoItens = permissaoItens;

/** GET /pedidos_venda/:id/itens?tipo=produtos|servicos */
module.exports.itens = async function (req, res) {
	try {
		const tipo = req.query.tipo === 'servicos' ? 'servicos' : 'produtos';
		const r = await registroDaRota(req, res);
		if (!r) return;
		const permissao = permissaoItens(r, tipo);
		if (!(await pode(permissao, req))) {
			return semPermissao(res, `consultar os ${tipo === 'servicos' ? 'serviços' : 'produtos'} ${doRegistro(r)} ${nomeRegistro(r)}`, permissao);
		}
		if (tipo === 'servicos') {
			const linhas = await consultar(`
				SELECT s.SEQUENCIA sequencia, s.SERVICO codigo, TRIM(d.APLICACAO) descricao, NULLIF(TRIM(s.COMPLEMENTO), '') complemento,
				       s.QUANTIDADE quantidade, s.UNITARIO unitario, s.DESCONTO desconto, s.QUANTIDADE * s.UNITARIO - s.DESCONTO total,
				       s.QTDE_MOV executado, s.QTDE_FATURADA faturado, s.APROVADO aprovado
				  FROM ${PRI()}.ser_orca s LEFT JOIN ${PUB()}.cad_serv d ON d.CODIGO = s.SERVICO
				 WHERE s.ORCAMENTO = :codigo ORDER BY s.SEQUENCIA`, { codigo: r.codigo });
			const itens = linhas.map((s) => ({
				...s, quantidade: numero(s.quantidade), unitario: arred(s.unitario, 2), desconto: numero(s.desconto), total: arred(s.total),
				executado: numero(s.executado), faturado: numero(s.faturado),
			}));
			return res.json({ tipo, registro: { codigo: r.codigo, entidade: entidade(r), situacao: r.situacao }, itens, total: arred(itens.reduce((a, i) => a + i.total, 0)) });
		}
		const linhas = await consultar(`
			SELECT p.SEQUENCIA sequencia, p.PRODUTO codigo, TRIM(d.DESCRICAO) descricao, NULLIF(TRIM(p.COMPLEMENTO), '') complemento, TRIM(p.UNIDADE) unidade,
			       p.QUANTIDADE quantidade, p.UNITARIO unitario, p.DESCONTO desconto, p.QUANTIDADE * p.UNITARIO - p.DESCONTO total,
			       p.QTDE_SEPARADA separado, p.QTDE_MOV movimentado, p.QTDE_FATURADA faturado, p.APROVADO aprovado,
			       COALESCE(NULLIF(p.SETOR_ESTOQUE_ID, 0), c.SETOR) setor
			  FROM ${PRI()}.pro_orca p
			  JOIN ${PRI()}.cad_orca c ON c.CODIGO = p.ORCAMENTO
			  LEFT JOIN ${PUB()}.cad_prod d ON d.CODIGO = p.PRODUTO
			 WHERE p.ORCAMENTO = :codigo ORDER BY p.SEQUENCIA`, { codigo: r.codigo });
		const itens = linhas.map((p) => ({
			sequencia: p.sequencia, codigo: p.codigo, descricao: p.descricao, complemento: p.complemento, unidade: p.unidade,
			quantidade: numero(p.quantidade), unitario: arred(p.unitario, 4), desconto: numero(p.desconto), total: arred(p.total),
			separado: numero(p.separado), faturado: numero(p.faturado), pendente: Math.max(0, arred(numero(p.quantidade) - numero(p.movimentado), 4)),
			setor: Number(p.setor) || 0,
		}));
		// Em aberto, como a janela "Produtos do orçamento/da O.S." do desktop: saldo atual e disponível no setor do item
		let comEstoque = false;
		if (r.situacao === 'EA' && itens.length && itens.length <= LIMITE_ESTOQUE) {
			const setor = require('../../services/compras/setor');
			const cache = new Map();
			for (const i of itens) {
				const chave = `${i.codigo}-${i.setor}`;
				if (!cache.has(chave)) {
					const [atual, real] = await Promise.all([
						setor.getEstoqueReal(i.codigo, i.setor, r.filial, 'S', 'funEstoqueAtual'),
						setor.getEstoqueReal(i.codigo, i.setor, r.filial),
					]);
					cache.set(chave, { atual: arred(atual, 4), real: arred(real, 4) });
				}
				const e = cache.get(chave);
				i.estoque_atual = e.atual;
				// Na OS o próprio separado já saiu do disponível; devolve, como o desktop
				i.disponivel = arred(e.real + (String(r.tipo) === '3' ? i.separado : 0), 4);
			}
			comEstoque = true;
		}
		res.json({ tipo, registro: { codigo: r.codigo, entidade: entidade(r), situacao: r.situacao }, itens, total: arred(itens.reduce((a, i) => a + i.total, 0)), com_estoque: comEstoque });
	} catch (erro) {
		console.error('Erro ao listar itens da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao carregar os itens.' });
	}
};

module.exports.LAUDO = LAUDO;
module.exports.ITENS = ITENS;
