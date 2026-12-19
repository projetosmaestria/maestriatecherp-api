const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const regrasVenda = require('./pedido_venda_parametros');
const statusPedido = require('../../services/vendas/status_pedido');
const {
	PERMISSAO, SITUACOES, LOG, consultar, executar, pode, semPermissao, entidade, agora, paraLatin1, dataBr, apelidoUsuario, ehContrato,
} = require('./pedido_venda').interno;
const { registroDaRota, nomeRegistro } = require('./pedido_venda_acoes').interno;

/*
 * Solicitação de aprovação do orçamento ou da OS em aberto (menu de contexto da consulta de orçamentos do SAX desktop:
 * "Solicitar Aprovação..." e "Cancelar Solicitação de Aprovação...", ORCAMENTOS.pas SolicitarAprovao1Click /
 * CancelarSolicitaodeAprovao1Click + uFrmSolicitacaoAprovacaoPedido.pas):
 *
 *   POST   /pedidos_venda/:id/solicitar_aprovacao  017.81  { descricao } o registro recebe o status do parâmetro da
 *          empresa STATUS_SOLICITACAO_APROVACAO_ID e a DATA_SOLICITACAO_APROVACAO; histórico em hist_orc com o texto
 *          do desktop + a descrição; os aprovadores recebem a notificação no sino
 *   DELETE /pedidos_venda/:id/solicitar_aprovacao  017.82  { motivo } volta para sem status (0), limpa a data, grava o
 *          histórico do cancelamento e avisa o vendedor (a mensagem do desktop vira notificação)
 *
 * Aprovadores (aviso do desktop em u_login.pas, TimerAvisoSolicitacaoAprovacaoTimer): colaboradores ativos com
 * "Receber alertas de pedidos aguardando aprovação" (cad_vend.AVISAR_SOLICITACAO_APROVACAO) que têm o vendedor do registro em
 * "Vendedores com pedido aguardando aprovação" (usuario_aprovacao_pedido, 003.08) ou não têm vendedor nenhum (= todos).
 * Quem solicitou não é avisado.
 *
 * A troca de status passa pela rotina única (services/vendas/status_pedido.js), com a linha no Log de status.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;

const CAMINHO_017 = PERMISSAO.novo.caminho;
const ACOES = {
	solicitar: { codigo: '017.81', nome: 'Solicitar Aprovação', caminho: CAMINHO_017 },
	cancelar: { codigo: '017.82', nome: 'Cancelar Solicitação de Aprovação', caminho: CAMINHO_017 },
};

// Textos gravados no histórico do registro (hist_orc), iguais aos do desktop
const TEXTO_SOLICITAR = 'PEDIDO/ORÇAMENTO ENVIADO PARA SOLICITAÇÃO DE APROVAÇÃO.';
const TEXTO_CANCELAR = 'CANCELAMENTO DA SOLICITAÇÃO DE APROVAÇÃO DO PEDIDO/ORÇAMENTO.';
const CAMINHO_PARAMETRO = 'Empresas &gt; Parâmetros da empresa &gt; Regras das telas &gt; Vendas: "Status de solicitação de aprovação"';

const maiuscula = (t) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
const artigo = (nome) => (nome.startsWith('ordem') ? 'a' : 'o');
const limpo = (t) => String(t ?? '').replace(/\0/g, '').trim();

/** Status de solicitação de aprovação da empresa do registro (sem empresa, a do login); 0 = não configurado. */
async function statusDaEmpresa(filial) {
	const e = await regrasVenda.empresa(filial);
	return Number(e && e.STATUS_SOLICITACAO_APROVACAO_ID) || 0;
}

/** O registro está aguardando aprovação: orçamento/OS em aberto, no status de solicitação da empresa. */
async function aguardando(r) {
	if (!r || r.situacao !== 'EA' || ehContrato(r)) return false;
	const st = await statusDaEmpresa(r.filial);
	return st > 0 && Number(r.status) === st;
}

async function gravarHistorico(codigo, usuario, texto, quando, transaction) {
	await executar(`
		INSERT INTO ${PRI()}.hist_orc (ORCAMENTO, USUARIO, DATA_ORCAMENTO, HORA_ORCAMENTO, OBSERVACAO)
		VALUES (:codigo, :usuario, :data, :hora, :texto)`,
	{ codigo, usuario, data: quando.data, hora: quando.hora, texto: paraLatin1(texto).slice(0, 600) }, transaction);
}

/** Aprovadores do registro (sem quem pediu). */
async function aprovadores(vendedor, quem) {
	const linhas = await consultar(`
		SELECT v.CODIGO codigo
		  FROM ${PUB()}.cad_vend v
		 WHERE v.AVISAR_SOLICITACAO_APROVACAO = 'S' AND COALESCE(v.ATIVO, 'S') <> 'N' AND v.CODIGO <> :quem
		   AND (NOT EXISTS (SELECT 1 FROM ${PRI()}.usuario_aprovacao_pedido u WHERE u.USUARIO_ID = v.CODIGO)
		        OR EXISTS (SELECT 1 FROM ${PRI()}.usuario_aprovacao_pedido u WHERE u.USUARIO_ID = v.CODIGO AND u.VENDEDOR_ID = :vendedor))`,
	{ quem: Number(quem) || 0, vendedor: Number(vendedor) || 0 }).catch(() => []);
	return linhas.map((l) => Number(l.codigo)).filter(Boolean);
}

/** Cliente e total do registro para o texto da notificação. */
async function dadosAviso(codigo) {
	const [d] = await consultar(`
		SELECT COALESCE(NULLIF(TRIM(cl.APELIDO), ''), TRIM(cl.NOME)) cliente, c.TOTAL_GERAL total
		  FROM ${PRI()}.cad_orca c LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
		 WHERE c.CODIGO = :codigo`, { codigo }).catch(() => []);
	if (!d) return '';
	const total = Number(d.total || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
	return `${d.cliente ? `Cliente: ${limpo(d.cliente)}. ` : ''}Total: ${total}.`;
}

/** Avisos no sino depois de gravar: falha no aviso não desfaz a solicitação. */
async function avisar(usuarios, dados) {
	for (const u of usuarios) {
		await notificacao.criar(u, dados).catch((erro) => console.error('Erro ao avisar a solicitação de aprovação:', erro));
	}
}

async function executarAcao(req, res, solicitar) {
	const acao = solicitar ? ACOES.solicitar : ACOES.cancelar;
	if (!(await pode(acao, req))) {
		return semPermissao(res, solicitar ? 'solicitar a aprovação de orçamentos e ordens de serviço' : 'cancelar a solicitação de aprovação de orçamentos e ordens de serviço', acao);
	}
	const texto = String((req.body && (solicitar ? req.body.descricao : req.body.motivo)) || '').trim();
	if (texto.length > 500) {
		const m = `${solicitar ? 'A descrição' : 'O motivo'} deve ter até 500 caracteres.`;
		return res.status(422).json({ message: m, erros: [m] });
	}

	const usuario = Number(req.userId) || 0;
	const quem = await apelidoUsuario(usuario);
	const quando = agora();
	let antes = null;
	let troca = null;
	const resultado = await db_principal.transaction(async (transaction) => {
		const r = await registroDaRota(req, res, transaction);
		if (!r) return { enviado: true };
		const nome = nomeRegistro(r);
		if (ehContrato(r)) return { status: 409, message: `A solicitação de aprovação não vale para contratos: use "Aprovar" do contrato ${r.codigo}.` };
		if (r.situacao !== 'EA') {
			return { status: 409, message: `Só orçamentos e ordens de serviço em aberto têm solicitação de aprovação: ${nome} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()}. Atualize a tela.` };
		}
		const st = await statusDaEmpresa(r.filial);
		if (solicitar && !st) {
			const m = `O status de solicitação de aprovação não está definido nos parâmetros desta empresa. Peça a um supervisor para escolher o status em ${CAMINHO_PARAMETRO}.`;
			return { status: 422, message: m, erros: [m] };
		}
		const jaAguarda = st > 0 && Number(r.status) === st;
		if (solicitar && jaAguarda) return { status: 409, message: `${maiuscula(nome)} já está aguardando aprovação.` };
		if (!solicitar && !jaAguarda) return { status: 409, message: `${maiuscula(nome)} não está aguardando aprovação (o status não é o de solicitação de aprovação). Atualize a tela.` };

		antes = r;
		troca = await statusPedido.trocar(transaction, {
			codigo: r.codigo, para: solicitar ? st : 0, apelido: quem.apelido || quem.nome || '',
			computador: req.computadorAuditoria || 'SAX Web', origem: solicitar ? 'solicitação de aprovação' : 'cancelamento da solicitação de aprovação',
		});
		await executar(`UPDATE ${PRI()}.cad_orca SET DATA_SOLICITACAO_APROVACAO = :data WHERE CODIGO = :codigo`,
			{ data: solicitar ? `${quando.data} ${quando.hora}` : null, codigo: r.codigo }, transaction);
		await gravarHistorico(r.codigo, usuario, `${solicitar ? TEXTO_SOLICITAR : TEXTO_CANCELAR}${texto ? `\r\n${texto}` : ''}`, quando, transaction);
		return { status: 200 };
	});
	if (resultado.enviado) return;
	if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message, ...(resultado.erros ? { erros: resultado.erros } : {}) });

	const nome = nomeRegistro(antes);
	const rotulos = { ...LOG.rotulos, solicitacao_aprovacao: 'Solicitação de aprovação em' };
	await auditoria.registrar(req, {
		...LOG, rotulos, entidade: entidade(antes), registroId: antes.codigo, acao: 'A',
		antes: { status: troca && troca.descricao_anterior ? troca.descricao_anterior : '', solicitacao_aprovacao: solicitar ? '' : 'Solicitada' },
		depois: { status: troca && troca.descricao ? troca.descricao : '', solicitacao_aprovacao: solicitar ? `${dataBr(quando.data)} ${quando.hora.slice(0, 5)}` : '', ...(texto ? { motivo: texto } : {}) },
		descricao: `nº ${antes.codigo} - ${solicitar ? 'aprovação solicitada' : 'solicitação de aprovação cancelada'}`,
	});

	const link = `sales/details_view/${antes.codigo}`;
	const resumo = await dadosAviso(antes.codigo);
	const por = quem.nome || quem.apelido || 'Um usuário';
	if (solicitar) {
		const lista = await aprovadores(antes.vendedor, usuario);
		await avisar(lista, {
			tipo: 'APROVACAO_PEDIDO', titulo: `${maiuscula(nome)} aguardando aprovação`,
			mensagem: `${por} solicitou a aprovação d${artigo(nome)} ${nome}. ${resumo}${texto ? ` Descrição: ${texto}` : ''}`,
			link, registroTabela: 'cad_orca', registroId: antes.codigo,
		});
		return res.json({ message: `Aprovação solicitada: ${nome} passou para o status "${(troca && troca.descricao) || ''}"${lista.length ? ` e ${lista.length === 1 ? '1 aprovador foi avisado' : `${lista.length} aprovadores foram avisados`}` : ''}.`, aprovadores_avisados: lista.length });
	}
	// Desktop: TMensagem.enviarMensagem ao vendedor do pedido (mesmo quando é ele quem cancela; aqui, só quando é outro)
	const vendedor = Number(antes.vendedor) || 0;
	if (vendedor && vendedor !== usuario) {
		await avisar([vendedor], {
			tipo: 'APROVACAO_PEDIDO', titulo: `Solicitação de aprovação d${artigo(nome)} ${nome} cancelada`,
			mensagem: `${por} cancelou a solicitação de aprovação d${artigo(nome)} ${nome}.${texto ? ` Motivo: ${texto}` : ''}`,
			link, registroTabela: 'cad_orca', registroId: antes.codigo,
		});
	}
	res.json({ message: `Solicitação de aprovação d${artigo(nome)} ${nome} cancelada: ${artigo(nome) === 'a' ? 'ela' : 'ele'} ficou sem status.` });
}

module.exports.solicitar = async function (req, res) {
	try { await executarAcao(req, res, true); } catch (erro) {
		console.error('Erro ao solicitar a aprovação:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao solicitar a aprovação. Nada foi gravado.' });
	}
};

module.exports.cancelar = async function (req, res) {
	try { await executarAcao(req, res, false); } catch (erro) {
		console.error('Erro ao cancelar a solicitação de aprovação:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao cancelar a solicitação. Nada foi gravado.' });
	}
};

/**
 * Bloco da prévia (GET /:id/resumo): aguardando aprovação, quando e quem solicitou e a descrição (último histórico da
 * solicitação em hist_orc). null quando o registro não está aguardando.
 */
async function blocoResumo(r) {
	if (!(await aguardando(r))) return null;
	const [c] = await consultar(`SELECT IF(DATA_SOLICITACAO_APROVACAO > '1900-01-01', DATE_FORMAT(DATA_SOLICITACAO_APROVACAO, '%Y-%m-%d %H:%i'), NULL) em
		FROM ${PRI()}.cad_orca WHERE CODIGO = :codigo`, { codigo: r.codigo });
	const [h] = await consultar(`
		SELECT h.OBSERVACAO texto, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) usuario
		  FROM ${PRI()}.hist_orc h LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.USUARIO
		 WHERE h.ORCAMENTO = :codigo AND h.OBSERVACAO LIKE :inicio
		 ORDER BY h.CODIGO DESC LIMIT 1`, { codigo: r.codigo, inicio: `${paraLatin1(TEXTO_SOLICITAR).slice(0, 30)}%` }).catch(() => []);
	const descricao = h ? limpo(String(h.texto || '').slice(paraLatin1(TEXTO_SOLICITAR).length)) : '';
	return { aguardando: true, em: c ? c.em : null, por: h ? limpo(h.usuario) : null, descricao: descricao || null };
}

module.exports.ACOES = ACOES;
module.exports.aguardando = aguardando;
module.exports.statusDaEmpresa = statusDaEmpresa;
module.exports.blocoResumo = blocoResumo;
