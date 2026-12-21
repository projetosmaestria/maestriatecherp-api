const crypto = require('crypto');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const cliente = require('../../services/assinatura/cliente');
const vigencia = require('../../services/vendas/contrato_vigencia');
const { LOG, consultar, executar, pode, semPermissao, agora, gravarObservacao, registroParaAcao, podeVer, permissaoConsulta, entidade } = require('./pedido_venda').interno;
const parametrosCliente = require('../../utils/parametros_cliente');

/*
 * Assinatura eletrônica de contratos (decisão 7c de 15/11/2026), orçamentos e pedidos de venda (19/12/2026, como o
 * "Assinatura Eletrônica" do menu de contexto de ORCAMENTOS.pas). O PDF é gerado pelo front (contrato padrão ou modelo
 * de documento) e vai para a plataforma configurada na empresa (XKEY Assinatura ou D4Sign — services/assinatura).
 *
 *   GET  /pedidos_venda/:id/assinatura             situação, histórico, plataforma (sem segredos) e signatários sugeridos
 *   GET  /pedidos_venda/:id/assinatura/cofres      017.86  D4Sign: cofres da conta e pastas do cofre (?cofre=)
 *   POST /pedidos_venda/:id/assinatura             017.86  envia { pdf (base64), signatarios: [{ nome, email, celular }], cofre, pasta }
 *   POST /pedidos_venda/:id/assinatura/reenviar    017.86  lembrete aos signatários
 *   POST /pedidos_venda/:id/assinatura/cancelar    017.86  cancela a solicitação
 *   POST /pedidos_venda/:id/assinatura/atualizar   consulta a situação na plataforma (D4Sign)
 *   GET  /pedidos_venda/:id/assinatura/documento   PDF assinado (D4Sign /download), em base64
 *   (as mesmas rotas em /pedidos_venda/:id/contrato/assinatura..., do envio de contratos, continuam valendo)
 *   POST /pedidos_venda/contratos/assinatura/retorno/:chave  retorno da plataforma (sem login; a chave é de cada envio)
 *
 * Situação no SAX Web: contrato_assinatura (tabela do SAX Web, scripts_banco/script_contratos.sql) — ENVIADO, ASSINADO,
 * RECUSADO, CANCELADO. Para o desktop continuar vendo os envios, grava também assinatura_eletronica (ACAO SOLICITACAO/
 * REENVIO/CANCELAMENTO; com SALVA_CONTRATO = S, o PDF enviado em CONTRATO_B64, como uRequestD4Sign.pas) e
 * arquivos_upload (documento, chave e cofre), como as units de integração do desktop.
 *
 * Retorno: na D4Sign o webhook do documento é cadastrado no envio (POST /documents/{uuid}/webhooks) com a URL
 * ASSINATURA_RETORNO_URL/pedidos_venda/contratos/assinatura/retorno/<chave secreta do envio>; sem ASSINATURA_RETORNO_URL
 * (endereço público da API) só o simulador local recebe o retorno e o restante usa "Atualizar situação".
 *
 * Status automático (integração D4Sign com ALTERA_STATUS = S, pela mesma troca de status da rota PUT /:id/status, com
 * log_status e auditoria): ao enviar, STATUS_SOLICITACAO_ASSINATURA (como o desktop, uRequestD4Sign.pas GravaLogStatus);
 * ao concluir a assinatura, STATUS_ASSINATURA_CONCLUIDA (coluna do SAX Web; o desktop não troca ao concluir).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const PERM = { codigo: '017.86', nome: 'Enviar contrato para assinatura eletrônica', caminho: require('./pedido_venda').interno.PERMISSAO.novo.caminho };
const NOMES = { ENVIADO: 'Enviado para assinatura', ASSINADO: 'Assinado', RECUSADO: 'Recusado', CANCELADO: 'Cancelado', ERRO: 'Erro no envio' };
const NOME_PLATAFORMA = { XKEY: 'MaestriaTech Assinatura', D4SIGN: 'D4Sign' };
const ROTULOS = { assinatura: 'Assinatura eletrônica' };
const emailValido = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());
const limpo = (t) => String(t ?? '').replace(/\0/g, '').trim();

async function tabelaPronta() {
	return vigencia.existeTabela('contrato_assinatura');
}

/** Última assinatura do registro (para a leitura, a prévia e a listagem) ou null. */
async function situacaoAtual(codigo) {
	if (!(await tabelaPronta())) return null;
	const [a] = await consultar(`
		SELECT ID id, PLATAFORMA plataforma, SITUACAO situacao, DATE_FORMAT(ENVIADO_EM, '%Y-%m-%d %H:%i') enviado_em,
		       DATE_FORMAT(ATUALIZADO_EM, '%Y-%m-%d %H:%i') atualizado_em, SIGNATARIOS signatarios, MENSAGEM mensagem, URL url
		  FROM ${PRI()}.contrato_assinatura WHERE CONTRATO_ID = :codigo ORDER BY ID DESC LIMIT 1`, { codigo });
	if (!a) return null;
	let signatarios = [];
	try { signatarios = JSON.parse(a.signatarios || '[]'); } catch (e) { signatarios = []; }
	return { ...a, situacao_nome: NOMES[a.situacao] || a.situacao, signatarios };
}

/**
 * Registro da rota (contrato, orçamento ou pedido de venda) com as mesmas regras de leitura do GET /pedidos_venda/:id:
 * empresas/setores liberados, "ver de outros" e a permissão de consulta da tela. Devolução não vai para assinatura.
 */
async function registroDaRota(req, res) {
	const helper = require('../../utils/helper.util');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const r = codigo ? await registroParaAcao(codigo) : null;
	if (!r || !(await podeVer(req, r))) { res.status(404).json({ message: 'Registro de venda não encontrado.' }); return null; }
	if (!['1', '2', '3', '4'].includes(String(r.tipo))) { res.status(409).json({ message: `O registro ${codigo} (${entidade(r).toLowerCase()}) não vai para assinatura eletrônica.` }); return null; }
	const consulta = permissaoConsulta(r);
	if (!(await pode(consulta, req))) { semPermissao(res, `consultar ${String(r.tipo) === '4' ? 'contratos' : 'este registro de venda'}`, consulta); return null; }
	r.nome = entidade(r);
	return r;
}

async function contrato(req, res) {
	const r = await registroDaRota(req, res);
	if (!r) return null;
	if (!(await tabelaPronta())) { res.status(409).json({ message: 'A assinatura eletrônica ainda não está instalada neste banco (falta o script scripts_banco/script_contratos.sql).' }); return null; }
	return r;
}

/** Nome do arquivo enviado e do assinado: Contrato-12.pdf, Orcamento-de-venda-12.pdf, Pedido-de-venda-12.pdf. */
const nomeArquivo = (r, sufixo = '') => `${r.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-')}-${r.codigo}${sufixo}.pdf`;

/**
 * Último envio feito pelo SAX desktop (uRequestD4Sign.pas / XKEY), que não passa por contrato_assinatura: só para a tela
 * avisar que o registro já foi enviado por lá. null quando não há, ou quando o documento também é de um envio do SAX Web.
 */
async function envioDesktop(codigo) {
	const [e] = await consultar(`
		SELECT DATE_FORMAT(a.DATA, '%Y-%m-%d') data, a.HORA hora, a.TIPO_INTEGRACAO plataforma, a.ARQUIVO_ID documento,
		       TRIM(a.EMAIL) email, TRIM(v.NOME) usuario
		  FROM ${PRI()}.assinatura_eletronica a
		  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = a.USUARIO_ID
		 WHERE a.CONTRATO_ID = :codigo AND a.ACAO = 'SOLICITACAO' AND IFNULL(a.ARQUIVO_ID, '') <> ''
		 ORDER BY a.ID DESC LIMIT 1`, { codigo }).catch(() => []);
	if (!e) return null;
	if (await tabelaPronta()) {
		const [web] = await consultar(`SELECT ID FROM ${PRI()}.contrato_assinatura WHERE CONTRATO_ID = :codigo AND DOCUMENTO_ID = :documento LIMIT 1`, { codigo, documento: e.documento });
		if (web) return null;
	}
	return { data: e.data, hora: String(e.hora || '').slice(0, 5), plataforma: NOME_PLATAFORMA[e.plataforma] || e.plataforma, email: e.email || '', usuario: e.usuario || '' };
}

/** GET /pedidos_venda/:id/assinatura (e /contrato/assinatura) */
module.exports.consultar = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const conf = await cliente.configuracao(r.filial);
		const historico = (await tabelaPronta()) ? await consultar(`
			SELECT ID id, PLATAFORMA plataforma, SITUACAO situacao, DATE_FORMAT(ENVIADO_EM, '%Y-%m-%d %H:%i') enviado_em,
			       DATE_FORMAT(ATUALIZADO_EM, '%Y-%m-%d %H:%i') atualizado_em, MENSAGEM mensagem
			  FROM ${PRI()}.contrato_assinatura WHERE CONTRATO_ID = :codigo ORDER BY ID DESC LIMIT 20`, { codigo: r.codigo }) : [];
		// Orçamento e pedido: o e-mail do destinatário do registro primeiro (EMAIL_DESTINATARIO, como o desktop)
		const [s] = await consultar(`
			SELECT TRIM(cl.NOME) cliente_nome,
			       COALESCE(${String(r.tipo) === '4' ? '' : "NULLIF(TRIM(c.EMAIL_DESTINATARIO), ''), "}NULLIF(TRIM(cl.EMAIL_FISCAL), ''), TRIM(cl.EMAIL)) cliente_email, TRIM(cl.CELULAR) cliente_celular,
			       TRIM(rf.NOME) responsavel_nome, COALESCE(NULLIF(TRIM(rf.EMAIL_FISCAL), ''), TRIM(rf.EMAIL)) responsavel_email, TRIM(rf.CELULAR) responsavel_celular
			  FROM ${PRI()}.cad_orca c
			  LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
			  LEFT JOIN ${PUB()}.cad_clie rf ON rf.CODIGO = c.CODIGO_RESPONSAVEL_FINANCEIRO
			 WHERE c.CODIGO = :codigo`, { codigo: r.codigo });
		const sugeridos = [{ nome: s.cliente_nome, email: s.cliente_email, celular: s.cliente_celular, papel: 'Cliente' }];
		if (s.responsavel_nome) sugeridos.push({ nome: s.responsavel_nome, email: s.responsavel_email, celular: s.responsavel_celular, papel: 'Responsável financeiro' });
		res.json({
			registro: { codigo: r.codigo, tipo: String(r.tipo), nome: r.nome }, desktop: await envioDesktop(r.codigo),
			plataforma: cliente.publica(conf), atual: await situacaoAtual(r.codigo),
			historico: historico.map((h) => ({ ...h, situacao_nome: NOMES[h.situacao] || h.situacao })),
			sugeridos: sugeridos.map((x) => ({ ...x, email: emailValido(x.email) ? x.email : '' })), pode_enviar: await pode(PERM, req),
		});
	} catch (erro) {
		console.error('Erro ao consultar a assinatura eletrônica:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar a assinatura eletrônica.' });
	}
};

/** POST /pedidos_venda/:id/assinatura (e /contrato/assinatura) */
module.exports.enviar = async function (req, res) {
	try {
		if (!(await pode(PERM, req))) return semPermissao(res, 'enviar documentos para assinatura eletrônica', PERM);
		const r = await contrato(req, res);
		if (!r) return;
		if (['CA', 'RE'].includes(r.situacao)) return res.status(409).json({ message: `O ${r.nome.toLowerCase()} ${r.codigo} está ${r.situacao === 'CA' ? 'cancelado' : 'reprovado'}: não pode ir para assinatura.` });
		const b = req.body || {};
		const erros = [];
		const pdf = String(b.pdf || '').replace(/^data:application\/pdf;base64,/, '');
		if (!pdf || !/^[A-Za-z0-9+/=\s]+$/.test(pdf.slice(0, 200))) erros.push('O PDF do documento não veio.');
		if (pdf.length > 14 * 1024 * 1024) erros.push('O PDF do documento passa de 10 MB.');
		// D4Sign: cofre e pasta (uuid) escolhidos no envio; vazios = padrões da empresa
		const cofre = limpo(b.cofre);
		const pasta = limpo(b.pasta);
		if (cofre && !/^[A-Za-z0-9-]{8,50}$/.test(cofre)) erros.push('Cofre da D4Sign inválido.');
		if (pasta && !/^[A-Za-z0-9-]{8,50}$/.test(pasta)) erros.push('Pasta da D4Sign inválida.');
		if (pasta && !cofre) erros.push('Escolha o cofre da pasta.');
		const signatarios = (Array.isArray(b.signatarios) ? b.signatarios : []).map((s) => ({
			nome: limpo(s.nome).slice(0, 100), email: limpo(s.email).toLowerCase().slice(0, 200), celular: limpo(s.celular).replace(/\D/g, '').slice(0, 13),
		})).filter((s) => s.email || s.celular);
		if (!signatarios.length) erros.push('Informe ao menos um signatário com e-mail.');
		signatarios.forEach((s, i) => { if (!emailValido(s.email)) erros.push(`E-mail inválido no signatário ${i + 1}${s.nome ? ` (${s.nome})` : ''}.`); });
		if (erros.length) return res.status(422).json({ message: `Corrija antes de enviar:<br>• ${erros.join('<br>• ')}`, erros });
		const conf = await cliente.configuracao(r.filial);
		if (!conf) return res.status(409).json({ message: 'Nenhuma plataforma de assinatura eletrônica ativa para esta empresa (MaestriaTech Assinatura ou D4Sign, em Integrações no MaestriaTech desktop).' });
		const atual = await situacaoAtual(r.codigo);
		if (atual && atual.situacao === 'ENVIADO') return res.status(409).json({ message: `O ${r.nome.toLowerCase()} ${r.codigo} já está aguardando assinatura: use Reenviar ou Cancelar a solicitação antes de enviar de novo.` });

		const chaveRetorno = crypto.randomBytes(16).toString('hex');
		const nome = nomeArquivo(r);
		const doTexto = String(r.tipo) === '4' ? 'o contrato' : `o ${r.nome.toLowerCase()}`;
		const envio = await cliente.enviar(conf, {
			pdfBase64: pdf, nome, signatarios, assunto: `${r.nome} ${r.codigo} para assinatura`, mensagem: `Segue ${doTexto} para assinatura.`,
			retorno: urlRetorno(conf, chaveRetorno), cofre: conf.plataforma === 'D4SIGN' ? cofre : '', pasta: conf.plataforma === 'D4SIGN' ? pasta : '',
		});
		// Seis bases antigas não têm COFRE/PASTA em arquivos_upload: grava só as colunas que existem
		const colunasUpload = new Set((await parametrosCliente.colunasExistentes('arquivos_upload', ['COFRE', 'PASTA']).catch(() => [])).map((c) => String(c).toUpperCase()));
		const extrasUpload = ['COFRE', 'PASTA'].filter((c) => colunasUpload.has(c));
		const quando = agora();
		const usuario = Number(req.userId) || 0;
		await db_principal.transaction(async (transaction) => {
			await executar(`
				INSERT INTO ${PRI()}.contrato_assinatura (CONTRATO_ID, PLATAFORMA, DOCUMENTO_ID, CHAVE_ASSINATURA, SITUACAO, SIGNATARIOS, RETORNO_CHAVE,
				       ENVIADO_EM, ATUALIZADO_EM, USUARIO_ID, MENSAGEM, URL)
				VALUES (:contrato, :plataforma, :documento, :chave, 'ENVIADO', :signatarios, :retorno, NOW(), NOW(), :usuario, :mensagem, :url)`,
			{
				contrato: r.codigo, plataforma: conf.plataforma, documento: envio.documento, chave: envio.chave || '', signatarios: JSON.stringify(signatarios),
				retorno: chaveRetorno, usuario: usuario || null, mensagem: `Enviado para ${signatarios.map((s) => s.email).join(', ')}`.slice(0, 500), url: envio.url || null,
			}, transaction);
			// Para o SAX desktop (uRequestD4Sign.pas / u_consultacontrato.pas: documento, chave, cofre e pasta do envio)
			await executar(`INSERT INTO ${PRI()}.arquivos_upload (CONTRATO_ID, ARQUIVO_ID, DOWNLOAD, SIGNING_KEY, URL, EMAIL_CONTRATANTE, CELULAR_CONTRATANTE${extrasUpload.map((c) => `, ${c}`).join('')})
				VALUES (:contrato, :documento, '', :chave, :url, :email, :celular${extrasUpload.map((c) => `, :${c.toLowerCase()}`).join('')})`,
			{ contrato: r.codigo, documento: envio.documento, chave: envio.chave || '', url: envio.url || '', email: signatarios.map((s) => s.email).join(';').slice(0, 500), celular: (signatarios[0].celular || '').slice(0, 15), cofre: envio.cofre || null, pasta: envio.pasta || null }, transaction)
				.catch((e) => console.error('Assinatura eletrônica: arquivos_upload não gravado:', e.message));
			// SALVA_CONTRATO = S: guarda o PDF enviado (CONTRATO_B64), como o desktop
			await executar(`INSERT INTO ${PRI()}.assinatura_eletronica (CONTRATO_ID, EMAIL, CELULAR, ARQUIVO_ID, DATA, HORA, USUARIO_ID, ACAO, TIPO_ENVIO, URL, NOME_ARQUIVO, CONTRATO_B64, TIPO_INTEGRACAO)
				VALUES (:contrato, :email, :celular, :documento, :data, :hora, :usuario, 'SOLICITACAO', 'EMAIL', :url, :nome, :b64, :tipo)`,
			{ contrato: r.codigo, email: signatarios[0].email.slice(0, 200), celular: (signatarios[0].celular || '').slice(0, 11), documento: envio.documento, data: quando.data, hora: quando.hora, usuario: usuario || null, url: envio.url || '', nome, b64: conf.salva === 'S' ? pdf.replace(/\s+/g, '') : '', tipo: conf.plataforma }, transaction)
				.catch((e) => console.error('Assinatura eletrônica: assinatura_eletronica não gravada:', e.message));
			await gravarObservacao(r.codigo, usuario, `${r.nome} enviado para assinatura eletrônica (${NOME_PLATAFORMA[conf.plataforma]}): ${signatarios.map((s) => s.email).join(', ')}`, quando, transaction);
		});
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, ...ROTULOS }, entidade: r.nome, registroId: r.codigo, acao: 'A',
			antes: { assinatura: atual ? NOMES[atual.situacao] : '' }, depois: { assinatura: `${NOMES.ENVIADO} (${signatarios.map((s) => s.email).join(', ')})` },
			descricao: `ASSINATURA ELETRÔNICA - Cód.: ${r.codigo}`,
		});
		const status = await aplicarStatusAutomatico(req, conf, r.codigo, 'SOLICITACAO');
		const avisos = [];
		if (status) avisos.push(`Status: ${status}.`);
		if (!envio.webhook) avisos.push('Sem retorno automático da plataforma neste servidor: use "Atualizar situação" para saber se já foi assinado.');
		res.status(201).json({ message: `${r.nome} ${r.codigo} enviado para assinatura (${signatarios.length} signatário(s)).${avisos.length ? ` ${avisos.join(' ')}` : ''}`, situacao: 'ENVIADO', status_nome: status || null });
	} catch (erro) {
		if (erro instanceof cliente.ErroAssinatura) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao enviar para assinatura:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao enviar para assinatura. Nada foi gravado.' });
	}
};

async function ultimaAberta(codigo) {
	const [a] = await consultar(`SELECT ID id, PLATAFORMA plataforma, DOCUMENTO_ID documento, CHAVE_ASSINATURA chave, SIGNATARIOS signatarios, SITUACAO situacao
		FROM ${PRI()}.contrato_assinatura WHERE CONTRATO_ID = :codigo ORDER BY ID DESC LIMIT 1`, { codigo });
	return a && a.situacao === 'ENVIADO' ? a : null;
}

/**
 * URL do retorno (webhook) deste envio: ASSINATURA_RETORNO_URL (endereço público da API) ou, só para o simulador local,
 * o endereço local da API. Sem nenhum dos dois, null (a plataforma real não alcançaria 127.0.0.1).
 */
function urlRetorno(conf, chave) {
	const base = process.env.ASSINATURA_RETORNO_URL || (cliente.enderecoLocal(conf.url) ? `http://127.0.0.1:${process.env.PORT || 3000}` : '');
	return base ? `${String(base).replace(/\/+$/, '')}/pedidos_venda/contratos/assinatura/retorno/${chave}` : null;
}

/**
 * Troca automática do status do contrato (integração D4Sign com ALTERA_STATUS = S) pela mesma rotina da rota de status
 * (log_status + auditoria). momento: SOLICITACAO ou ASSINADO. Não interrompe a operação: devolve o nome do status
 * aplicado ou null.
 */
async function aplicarStatusAutomatico(req, conf, codigo, momento) {
	const status = cliente.statusAutomatico(conf, momento);
	if (!status) return null;
	try {
		const { trocarStatus } = require('./pedido_venda').interno;
		const semUsuario = !(Number(req.userId) > 0);
		const r = await trocarStatus(req, codigo, status, { verificarAcesso: false, origem: `assinatura eletrônica (${NOME_PLATAFORMA[conf.plataforma] || conf.plataforma})`, ...(semUsuario ? { apelido: NOME_PLATAFORMA[conf.plataforma] } : {}) });
		if (r.status !== 200) {
			console.error(`Assinatura eletrônica: status automático ${status} não aplicado no registro ${codigo}: ${r.message}`);
			return null;
		}
		return r.descricao;
	} catch (erro) {
		console.error('Assinatura eletrônica: erro na troca automática de status:', erro);
		return null;
	}
}

/** Requisição "do sistema" para gravar o retorno da plataforma (sem usuário logado). */
const reqDaPlataforma = (req, plataforma) => ({ headers: req.headers || {}, ip: req.ip, socket: req.socket, userId: 0, origemAuditoria: 'ASSINATURA', _apelidoAuditoria: NOME_PLATAFORMA[plataforma] || 'ASSINATURA' });

/**
 * Muda a situação do envio (só se ainda estiver ENVIADO: o retorno repetido e a corrida com "Atualizar" não gravam de
 * novo). Com ASSINADO, aplica o status automático da integração. Devolve false se outro já tinha mudado.
 */
async function mudarSituacao(req, id, codigo, situacao, mensagem, acaoDesktop, conf, nome = 'Contrato') {
	const quando = agora();
	const mudou = await db_principal.transaction(async (transaction) => {
		const res = await executar(`UPDATE ${PRI()}.contrato_assinatura SET SITUACAO = :situacao, ATUALIZADO_EM = NOW(), MENSAGEM = :mensagem WHERE ID = :id AND SITUACAO = 'ENVIADO'`,
			{ situacao, mensagem: mensagem.slice(0, 500), id }, transaction);
		const afetadas = Array.isArray(res) && res[0] && typeof res[0] === 'object' ? res[0].affectedRows : undefined;
		if (afetadas === 0) return false;
		if (acaoDesktop) {
			await executar(`INSERT INTO ${PRI()}.assinatura_eletronica (CONTRATO_ID, DATA, HORA, USUARIO_ID, ACAO, TIPO_ENVIO) VALUES (:codigo, :data, :hora, :usuario, :acao, 'EMAIL')`,
				{ codigo, data: quando.data, hora: quando.hora, usuario: Number(req.userId) || null, acao: acaoDesktop }, transaction).catch(() => null);
		}
		await gravarObservacao(codigo, Number(req.userId) || 0, `Assinatura eletrônica: ${mensagem}`, quando, transaction);
		return true;
	});
	if (!mudou) return false;
	await auditoria.registrar(req, {
		...LOG, rotulos: { ...LOG.rotulos, ...ROTULOS }, entidade: nome, registroId: codigo, acao: 'A',
		antes: { assinatura: NOMES.ENVIADO }, depois: { assinatura: NOMES[situacao] || situacao }, descricao: `ASSINATURA ELETRÔNICA - Cód.: ${codigo} - ${mensagem}`,
	}).catch(() => null);
	if (situacao === 'ASSINADO') await aplicarStatusAutomatico(req, conf, codigo, 'ASSINADO');
	return true;
}

/** POST /pedidos_venda/:id/assinatura/reenviar */
module.exports.reenviar = async function (req, res) {
	try {
		if (!(await pode(PERM, req))) return semPermissao(res, 'reenviar documentos para assinatura eletrônica', PERM);
		const r = await contrato(req, res);
		if (!r) return;
		const a = await ultimaAberta(r.codigo);
		if (!a) return res.status(409).json({ message: `O ${r.nome.toLowerCase()} ${r.codigo} não está aguardando assinatura.` });
		const conf = await cliente.configuracao(r.filial);
		if (!conf || conf.plataforma !== a.plataforma) return res.status(409).json({ message: 'A plataforma do envio não está mais ativa nesta empresa.' });
		let email = '';
		try { email = (JSON.parse(a.signatarios || '[]')[0] || {}).email || ''; } catch (e) { email = ''; }
		const lembrete = await cliente.reenviar(conf, { documento: a.documento, chave: a.chave, email, mensagem: `Lembrete: ${String(r.tipo) === '4' ? 'o contrato' : `o ${r.nome.toLowerCase()}`} aguarda a sua assinatura.` });
		const quando = agora();
		await executar(`UPDATE ${PRI()}.contrato_assinatura SET ATUALIZADO_EM = NOW(), MENSAGEM = 'Lembrete reenviado' WHERE ID = :id`, { id: a.id });
		await executar(`INSERT INTO ${PRI()}.assinatura_eletronica (CONTRATO_ID, EMAIL, DATA, HORA, USUARIO_ID, ACAO, TIPO_ENVIO, ARQUIVO_ID, TIPO_INTEGRACAO) VALUES (:codigo, :email, :data, :hora, :usuario, 'REENVIO', 'EMAIL', :documento, :tipo)`,
			{ codigo: r.codigo, email, data: quando.data, hora: quando.hora, usuario: Number(req.userId) || null, documento: a.documento, tipo: a.plataforma }).catch(() => null);
		await auditoria.registrar(req, { ...LOG, entidade: r.nome, registroId: r.codigo, acao: 'A', descricao: `ASSINATURA ELETRÔNICA - Cód.: ${r.codigo} - lembrete reenviado` }).catch(() => null);
		const n = (lembrete && lembrete.enviados) || 1;
		res.json({ message: n > 1 ? `Lembrete enviado a ${n} signatários que ainda não assinaram.` : 'Lembrete enviado ao signatário.', enviados: n });
	} catch (erro) {
		if (erro instanceof cliente.ErroAssinatura) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao reenviar a assinatura:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao reenviar.' });
	}
};

/** POST /pedidos_venda/:id/assinatura/cancelar */
module.exports.cancelar = async function (req, res) {
	try {
		if (!(await pode(PERM, req))) return semPermissao(res, 'cancelar a assinatura eletrônica', PERM);
		const r = await contrato(req, res);
		if (!r) return;
		const a = await ultimaAberta(r.codigo);
		if (!a) return res.status(409).json({ message: `O ${r.nome.toLowerCase()} ${r.codigo} não está aguardando assinatura.` });
		const conf = await cliente.configuracao(r.filial);
		if (!conf || conf.plataforma !== a.plataforma) return res.status(409).json({ message: 'A plataforma do envio não está mais ativa nesta empresa.' });
		await cliente.cancelar(conf, { documento: a.documento, chave: a.chave });
		await mudarSituacao(req, a.id, r.codigo, 'CANCELADO', 'solicitação cancelada', 'CANCELAMENTO', conf, r.nome);
		res.json({ message: 'Solicitação de assinatura cancelada.', situacao: 'CANCELADO' });
	} catch (erro) {
		if (erro instanceof cliente.ErroAssinatura) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao cancelar a assinatura:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao cancelar a solicitação.' });
	}
};

/** POST /pedidos_venda/:id/assinatura/atualizar — consulta a plataforma (D4Sign); XKEY depende do retorno. */
module.exports.atualizar = async function (req, res) {
	try {
		const r = await contrato(req, res);
		if (!r) return;
		const a = await ultimaAberta(r.codigo);
		if (!a) return res.json({ message: 'Nada a atualizar.', atual: await situacaoAtual(r.codigo) });
		const conf = await cliente.configuracao(r.filial);
		const situacao = conf && conf.plataforma === a.plataforma ? await cliente.consultarSituacao(conf, { documento: a.documento }) : null;
		if (situacao && situacao !== 'ENVIADO') await mudarSituacao(req, a.id, r.codigo, situacao, NOMES[situacao].toLowerCase(), null, conf, r.nome);
		res.json({ message: situacao && situacao !== 'ENVIADO' ? `Situação atualizada: ${NOMES[situacao]}.` : 'Ainda aguardando a assinatura.', atual: await situacaoAtual(r.codigo) });
	} catch (erro) {
		if (erro instanceof cliente.ErroAssinatura) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao atualizar a assinatura:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar a plataforma.' });
	}
};

/** GET /pedidos_venda/:id/assinatura/documento — PDF assinado (D4Sign), em base64 { nome, pdf }. */
module.exports.documento = async function (req, res) {
	try {
		const r = await contrato(req, res);
		if (!r) return;
		const [a] = await consultar(`SELECT PLATAFORMA plataforma, DOCUMENTO_ID documento, SITUACAO situacao
			FROM ${PRI()}.contrato_assinatura WHERE CONTRATO_ID = :codigo ORDER BY ID DESC LIMIT 1`, { codigo: r.codigo });
		if (!a || a.situacao !== 'ASSINADO') return res.status(409).json({ message: `O ${r.nome.toLowerCase()} ${r.codigo} ainda não foi assinado.` });
		const conf = await cliente.configuracao(r.filial);
		if (!conf || conf.plataforma !== a.plataforma) return res.status(409).json({ message: 'A plataforma do envio não está mais ativa nesta empresa.' });
		const arq = await cliente.baixarAssinado(conf, { documento: a.documento });
		res.json({ nome: nomeArquivo(r, '-assinado'), pdf: arq.pdf.toString('base64') });
	} catch (erro) {
		if (erro instanceof cliente.ErroAssinatura) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao baixar o documento assinado:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao baixar o documento assinado.' });
	}
};

/**
 * GET /pedidos_venda/:id/assinatura/cofres?cofre= — D4Sign: cofres da conta e as pastas do cofre escolhido (ou do padrão
 * da empresa), para o envio. Só com a D4Sign ativa na empresa do registro.
 */
module.exports.cofres = async function (req, res) {
	try {
		if (!(await pode(PERM, req))) return semPermissao(res, 'enviar documentos para assinatura eletrônica', PERM);
		const r = await registroDaRota(req, res);
		if (!r) return;
		const conf = await cliente.configuracao(r.filial);
		if (!conf || conf.plataforma !== 'D4SIGN') return res.status(409).json({ message: 'A D4Sign não está ativa nesta empresa.' });
		const cofres = await cliente.listarCofres(conf);
		const pedido = limpo(req.query.cofre);
		const cofre = (pedido && cofres.some((c) => c.uuid === pedido) && pedido)
			|| (conf.cofre_padrao && cofres.some((c) => c.uuid === conf.cofre_padrao) && conf.cofre_padrao) || (cofres[0] && cofres[0].uuid) || null;
		const pastas = cofre ? await cliente.listarPastas(conf, cofre) : [];
		const pasta = cofre === conf.cofre_padrao && conf.pasta_padrao && pastas.some((p) => p.uuid === conf.pasta_padrao) ? conf.pasta_padrao : null;
		res.json({ cofres, pastas, cofre, pasta, cofre_padrao: conf.cofre_padrao || null, pasta_padrao: conf.pasta_padrao || null });
	} catch (erro) {
		if (erro instanceof cliente.ErroAssinatura) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao listar os cofres da D4Sign:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar os cofres da D4Sign.' });
	}
};

/**
 * GET /pedidos_venda/assinatura/ativa — alguma empresa liberada ao usuário tem a assinatura eletrônica ligada (XKEY
 * Assinatura ou D4Sign)? { ativa, empresas }. Orçamentos e pedidos só mostram o item "Assinatura eletrônica" quando ativa
 * (como o desktop, ORCAMENTOS.pas: popAssinaturaEletronica.Visible), e o envio confere a empresa de cada registro.
 */
module.exports.ativa = async function (req, res) {
	try {
		const linhas = await consultar(`
			SELECT EMPRESA_ID empresa FROM ${PRI()}.integracao_assinaturaeletronicad4sign WHERE ATIVO = 'S' AND TRIM(IFNULL(URL, '')) <> ''
			UNION SELECT EMPRESA_ID FROM ${PRI()}.integracao_assinaturaeletronica WHERE ATIVO = 'S' AND TRIM(IFNULL(URL, '')) <> ''`).catch(() => []);
		const filiais = require('../../utils/filiais_usuario');
		const permitidas = await filiais.permitidas(req);
		const todas = permitidas === null || permitidas === undefined;
		const empresas = [...new Set(linhas.map((l) => Number(l.empresa)))]
			.filter((e) => e === 0 || todas || (Array.isArray(permitidas) && permitidas.map(Number).includes(e)));
		res.json({ ativa: empresas.length > 0, empresas });
	} catch (erro) {
		console.error('Erro ao consultar se a assinatura eletrônica está ativa:', erro);
		res.status(500).json({ message: 'Erro ao consultar a assinatura eletrônica.' });
	}
};

const EVENTO_TEXTO = {
	email_nao_entregue: (e) => `e-mail não entregue${e ? ` a ${e}` : ''} (retorno da plataforma)`,
	signatario_assinou: (e) => `assinado por ${e || 'um signatário'}; aguardando os demais (retorno da plataforma)`,
};

/**
 * POST /pedidos_venda/contratos/assinatura/retorno/:chave — retorno da plataforma (sem login; chave secreta de cada envio).
 * D4Sign (form-data/urlencoded ou JSON): uuid, type_post (1 finalizado → ASSINADO, 3 cancelado → CANCELADO; 2 e-mail
 * não entregue e 4 um signatário assinou: só a mensagem), message, email. XKEY: { document_key, status }.
 * Idempotente: o mesmo retorno repetido (a D4Sign tenta de novo por até 27 h) não grava de novo. A resposta não traz dados.
 */
module.exports.retorno = async function (req, res) {
	try {
		const chave = String(req.params.chave || '');
		if (!/^[a-f0-9]{32}$/.test(chave) || !(await tabelaPronta())) return res.status(404).json({ message: 'Retorno não encontrado.' });
		const [a] = await consultar(`SELECT ID id, CONTRATO_ID contrato, PLATAFORMA plataforma, DOCUMENTO_ID documento, SITUACAO situacao, MENSAGEM mensagem
			FROM ${PRI()}.contrato_assinatura WHERE RETORNO_CHAVE = :chave`, { chave });
		if (!a) return res.status(404).json({ message: 'Retorno não encontrado.' });
		const n = cliente.normalizarRetorno(req.body || {});
		// D4Sign: o uuid do documento é obrigatório e precisa ser o deste envio
		if ((a.plataforma === 'D4SIGN' && !n.documento) || (n.documento && String(n.documento) !== String(a.documento))) return res.status(409).json({ message: 'Documento não confere.' });
		if (a.situacao !== 'ENVIADO') return res.json({ ok: true });
		const codigo = Number(a.contrato);
		if (!n.situacao) {
			// Evento sem mudança de situação: só a mensagem (e a observação), uma vez
			const texto = EVENTO_TEXTO[n.evento] && EVENTO_TEXTO[n.evento](n.email).slice(0, 500);
			if (texto && texto !== a.mensagem) {
				await executar(`UPDATE ${PRI()}.contrato_assinatura SET ATUALIZADO_EM = NOW(), MENSAGEM = :mensagem WHERE ID = :id AND SITUACAO = 'ENVIADO'`, { mensagem: texto, id: a.id });
				await gravarObservacao(codigo, 0, `Assinatura eletrônica: ${texto}`, agora());
			}
			return res.json({ ok: true });
		}
		const reg = await registroParaAcao(codigo);
		const conf = await cliente.configuracao(reg ? reg.filial : 0);
		await mudarSituacao(reqDaPlataforma(req, a.plataforma), a.id, codigo, n.situacao, `${NOMES[n.situacao].toLowerCase()} (retorno da plataforma)`, null,
			conf && conf.plataforma === a.plataforma ? conf : null, reg ? entidade(reg) : 'Contrato');
		res.json({ ok: true });
	} catch (erro) {
		console.error('Erro no retorno da assinatura eletrônica:', erro);
		res.status(500).json({ message: 'Erro ao processar o retorno.' });
	}
};

/**
 * Middleware da rota de retorno: o webhook da D4Sign chega em form-data (multipart) ou urlencoded (o urlencoded e o
 * JSON o app.js já lê). Só campos de texto pequenos: arquivo, campo grande ou corpo inválido viram 400 sem detalhes.
 */
module.exports.lerFormulario = function (req, res, seguir) {
	if (!/^multipart\/form-data/i.test(String((req.headers && req.headers['content-type']) || ''))) return seguir();
	const form = require('formidable')({ maxFiles: 0, maxFields: 50, maxFieldsSize: 64 * 1024, allowEmptyFiles: false });
	form.parse(req, (erro, campos) => {
		if (erro) return res.status(400).json({ message: 'Retorno inválido.' });
		req.body = Object.fromEntries(Object.entries(campos || {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
		return seguir();
	});
};

module.exports.situacaoAtual = situacaoAtual;
module.exports.PERM = PERM;
module.exports.NOMES = NOMES;
