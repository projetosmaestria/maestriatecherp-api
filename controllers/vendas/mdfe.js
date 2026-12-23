const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const mdfes = require('../../services/vendas/mdfe');
const { mdfe: sysnf, mdfeEventos, mdfeRecuperar, mdfeAbertos } = require('../../services/fiscal/sysnf');
const filtrosMdfe = require('./mdfe_filtros');
const { SITUACOES } = require('../../services/vendas/mdfe_tabelas');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * Consulta de MDF-e (SAX desktop: _Shared/uConsMDFe.pas): só a parte HTTP (permissões, empresas do usuário,
 * resposta e auditoria). As regras ficam em services/vendas/mdfe.js e, na transmissão pelo SysNF, em
 * services/fiscal/sysnf/mdfe.js, mdfe_eventos.js (encerrar e cancelar), mdfe_recuperar.js (XML) e mdfe_abertos.js.
 * Permissões do desktop (033 - Gerenciador de faturamentos): baixar e recuperar o XML, transmitir, consultar na SEFAZ e
 * encerrar (também por XML) exigem a 033.20, o DAMDFE a 033.02, cancelar a 033.03 e excluir a 033.04 e a 033.09, como no desktop.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';
const PERMISSOES = {
	xml: [{ codigo: '033.20', funcao: 'Nota Fiscal Eletrônica (NF-e) (033.20)' }],
	transmitir: [{ codigo: '033.20', funcao: 'Nota Fiscal Eletrônica (NF-e) (033.20)' }],
	encerrar: [{ codigo: '033.20', funcao: 'Nota Fiscal Eletrônica (NF-e) (033.20)' }],
	cancelar: [{ codigo: '033.03', funcao: 'Cancelar (Saída) (033.03)' }],
	damdfe: [{ codigo: '033.02', funcao: '(Re)Imprimir faturamento (033.02)' }],
	excluir: [{ codigo: '033.04', funcao: 'Excluir (Saída) (033.04)' }, { codigo: '033.09', funcao: 'Excluir (Entrada) (033.09)' }],
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, nao_permitido: 409, sem_xml: 422, sem_acesso: 403, sem_tabela: 409 };

const nomeSituacao = (s) => SITUACOES[s] || s;
const opcoesDoUsuario = (req) => ({ filialLiberada: (filial) => filiais.liberada(req, filial) });

/** 403 com o caminho das permissões que faltam; null quando o usuário tem todas. */
async function barrarSemPermissao(req, res, lista, acao) {
	const faltando = [];
	for (const p of lista) {
		if (!(await helper.verificarPermissao(p.codigo, req.userId))) faltando.push(p);
	}
	if (!faltando.length) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${faltando.map((p) => p.funcao).join(' e ')}</small>`,
		permissao: faltando.map((p) => p.codigo).join(','),
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof mdfes.ErroMdfe) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`MDF-e: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Empresas que o usuário pode ver, para o filtro da tela. */
async function empresasDoUsuario(req) {
	const linhas = await principal.query(`SELECT FILIAL valor, CONCAT(LPAD(FILIAL, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL), '')) texto
		FROM empresas WHERE SITUACAO = 'A'${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
	return linhas.map((l) => ({ valor: String(l.valor), texto: l.texto }));
}

/** GET /mdfe — listagem (filial, data_inicial, data_final, transacao, serie, cancelada, situacoes, texto, avancado, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await mdfes.listar(req.query, {
			permitido: await filtrosMdfe.permitido(req),
			condicaoFiliais: await filiais.condicao(req, 'm.filial'),
		}));
	} catch (erro) {
		responderErro(res, erro, 'carregar os MDF-e');
	}
};

/** GET /mdfe/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosMdfe.catalogo(req, res);

/** GET /mdfe/opcoes — empresas do usuário, séries de MDF-e, transações usadas e situações. */
module.exports.opcoes = async function (req, res) {
	try {
		const lista = await filiais.permitidas(req);
		const condicaoFiliais = (coluna) => (lista === null ? '' : lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0');
		res.json({ empresas: await empresasDoUsuario(req), ...(await mdfes.opcoesDaTela(condicaoFiliais)) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções');
	}
};

/** GET /mdfe/:id — MDF-e completo com condutores, CIOT, notas, trajeto e seguros. */
module.exports.read = async function (req, res) {
	try {
		res.json(await mdfes.detalhar(req.params.id, opcoesDoUsuario(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o MDF-e');
	}
};

/** GET /mdfe/:id/xml?tipo=cancelamento — arquivo XML guardado (exige 033.20). */
module.exports.xml = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.xml, 'baixar o XML do MDF-e')) return;
		const { nome, conteudo } = await mdfes.xml(req.params.id, req.query.tipo, opcoesDoUsuario(req));
		res.setHeader('Content-Type', 'application/xml; charset=utf-8');
		res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
		res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
		res.send(conteudo);
	} catch (erro) {
		responderErro(res, erro, 'baixar o XML do MDF-e');
	}
};

// ------------------------------------------------------------------ SysNF (transmitir, consultar na SEFAZ, DAMDFE)

/** MDF-e da empresa liberada ao usuário; o de outra empresa responde 404, como se não existisse. */
async function lerLiberado(req) {
	try { return await mdfes.ler(req.params.id, opcoesDoUsuario(req)); } catch (erro) {
		if (erro instanceof mdfes.ErroMdfe && erro.tipo === 'sem_acesso') throw new mdfes.ErroMdfe('nao_encontrado', `MDF-e ${req.params.id} não encontrado.`);
		throw erro;
	}
}

/** Erro do SysNF (ErroDocumento) com o status e o que a tela precisa; o resto segue para responderErro. */
function responderSysnf(res, e, contexto) {
	if (e instanceof mdfes.ErroMdfe || !e || !(Number(e.status) >= 400)) return responderErro(res, e, contexto);
	return res.status(e.status).json({
		message: e.message, erros: Array.isArray(e.erros) && e.erros.length ? e.erros : [e.message],
		situacao: e.situacao || null, codigo: e.codigo || null, chave_acesso: e.chave_acesso || null,
	});
}

const codigoReal = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;
const rotulo = (m) => `${m.serie_nome || m.serie || ''}-${String(m.numero).padStart(9, '0')}`;
const ROTULOS_SITUACAO = { situacao: 'Situação', chave: 'Chave de acesso', protocolo: 'Protocolo' };

const comId = (m) => ({ ...m, id: m.id ? helper.verificarCodificarPk(m.id) : null });
async function abertosDoVeiculo(req, novo) {
	const r = await mdfeAbertos.doVeiculo(novo, opcoesDoUsuario(req));
	return { ...r, mdfes: r.mdfes.map(comId) };
}

/** GET /mdfe/abertos — MDF-e do SAX em aberto que podem fazer a SEFAZ recusar o do veículo (sem permissão própria: é um aviso do cadastro). */
module.exports.abertos = async function (req, res) {
	try {
		const { filial, placa, tipo_emitente, uf_carregamento, uf_descarregamento, ignorar } = req.query;
		res.json(await abertosDoVeiculo(req, { filial, placa, tipo_emitente, uf_carregamento, uf_descarregamento, ignorar: ignorar ? Number(helper.verificarDecodificarPk(ignorar)) || 0 : 0 }));
	} catch (erro) {
		responderSysnf(res, erro, 'conferir os MDF-e em aberto');
	}
};

/** GET /mdfe/abertos_sefaz?filial= — MDF-e que a SEFAZ tem em aberto para a empresa, estejam ou não no SAX (exige 033.20). */
module.exports.abertosSefaz = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.transmitir, 'consultar MDF-e na SEFAZ')) return;
		const r = await mdfeAbertos.naSefaz(req.query.filial, opcoesDoUsuario(req));
		await auditoria.logDesktop(req, '5', `CONSULTA DE MDF-e EM ABERTO NA SEFAZ PELO SYSNF: empresa ${r.filial}; ${r.mdfes.length} em aberto; Ambiente: ${nomeAmbiente(r.ambiente)}`);
		res.json({ ...r, mdfes: r.mdfes.map(comId) });
	} catch (erro) {
		responderSysnf(res, erro, 'consultar os MDF-e em aberto na SEFAZ');
	}
};

/** POST /mdfe/:id/recuperar_xml { arquivo } — guarda no SAX o XML autorizado (exige 033.20). */
module.exports.recuperarXml = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.xml, 'recuperar o XML do MDF-e')) return;
		const m = await lerLiberado(req);
		const r = await mdfeRecuperar.recuperar(codigoReal(req), { arquivo: (req.body || {}).arquivo });
		if (r.gravado) {
			const origem = { arquivo: 'arquivo enviado', sysnf: 'SysNF', sefaz: 'protocolo da SEFAZ' }[r.origem];
			await auditoria.logDesktop(req, '5', `RECUPERAÇÃO DO XML DE MDF-e: ${rotulo(m)}; Origem: ${origem}; Protocolo: ${r.protocolo || ''}`);
			await auditoria.registrar(req, {
				tabela: 'cad_mdfe', entidade: 'MDF-e', registroId: m.codigo, acao: 'A', descricao: `XML do MDF-e ${rotulo(m)} recuperado`,
				antes: { xml: m.xml.autorizado ? 'Incompleto' : 'Sem XML guardado' }, depois: { xml: `Guardado (${origem})` }, rotulos: { xml: 'XML autorizado' },
			});
		}
		res.json(r);
	} catch (erro) {
		responderSysnf(res, erro, 'recuperar o XML do MDF-e');
	}
};

/** GET /mdfe/:id/previa_emissao — tudo que falta para transmitir, sem enviar (exige 033.20). */
module.exports.previaEmissao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.transmitir, 'transmitir MDF-e')) return;
		const m = await lerLiberado(req);
		const r = await sysnf.previa(codigoReal(req));
		// O aviso não pode impedir a transmissão: se a consulta falhar, segue sem ele
		const abertos = await abertosDoVeiculo(req, {
			filial: m.filial, placa: m.veiculo.placa, tipo_emitente: m.tipo_emitente, uf_carregamento: m.percurso.carregamento.uf, uf_descarregamento: m.percurso.descarregamento.uf, ignorar: codigoReal(req),
		}).catch((e) => { if (!(e.status < 500)) console.error('MDF-e: os em aberto não foram conferidos na prévia:', e.message); return null; });
		res.json({ ...r, abertos });
	} catch (erro) {
		responderSysnf(res, erro, 'conferir o MDF-e antes de transmitir');
	}
};

/** POST /mdfe/:id/transmitir — transmite pelo SysNF (exige 033.20). */
module.exports.transmitir = async function (req, res) {
	const titulo = 'TRANSMISSÃO DE MDF-e PELO SYSNF';
	let m = null;
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.transmitir, 'transmitir MDF-e')) return;
		m = await lerLiberado(req);
		const r = await sysnf.emitir(codigoReal(req));
		await auditoria.logDesktop(req, '5', `${titulo}: ${rotulo(m)}; AUTORIZADO; Chave: ${r.chave_acesso}; Protocolo: ${r.protocolo || ''}; Ambiente: ${r.ambiente === 'producao' ? 'Produção' : 'Homologação'}`);
		await auditoria.registrar(req, {
			tabela: 'cad_mdfe', entidade: 'MDF-e', registroId: m.codigo, acao: 'A', descricao: `MDF-e ${rotulo(m)} transmitido e autorizado`,
			antes: { situacao: m.situacao_nome, chave: '', protocolo: m.transmissao.protocolo },
			depois: { situacao: 'Autorizado', chave: r.chave_acesso, protocolo: r.protocolo || '' }, rotulos: ROTULOS_SITUACAO,
		});
		res.json(r);
	} catch (erro) {
		if (m && erro && erro.situacao) {
			await auditoria.logDesktop(req, '5', `${titulo}: ${rotulo(m)}; Situação: ${sysnf.SITUACOES[erro.situacao] || erro.situacao}; ${String(erro.message || '').slice(0, 600)}`);
			if (erro.situacao !== m.situacao && !(erro.situacao === 'C' && m.cancelada)) {
				await auditoria.registrar(req, {
					tabela: 'cad_mdfe', entidade: 'MDF-e', registroId: m.codigo, acao: 'A', descricao: `MDF-e ${rotulo(m)} transmitido: ${sysnf.SITUACOES[erro.situacao] || erro.situacao}`,
					antes: { situacao: m.situacao_nome }, depois: { situacao: nomeSituacao(erro.situacao) }, rotulos: ROTULOS_SITUACAO,
				});
			}
		}
		responderSysnf(res, erro, 'transmitir o MDF-e');
	}
};

/** POST /mdfe/:id/consultar_sefaz — consulta a SEFAZ e atualiza a situação (exige 033.20). */
module.exports.consultarSefaz = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.transmitir, 'consultar MDF-e na SEFAZ')) return;
		const m = await lerLiberado(req);
		const r = await sysnf.consultar(codigoReal(req));
		await auditoria.logDesktop(req, '5', `CONSULTA/ATUALIZAÇÃO DE MDF-e PELO SYSNF: ${rotulo(m)}; SEFAZ: ${r.situacao_sefaz}${r.atualizado ? `; atualizado para ${sysnf.SITUACOES[r.situacao] || r.situacao}` : ''}`);
		if (r.atualizado) {
			await auditoria.registrar(req, {
				tabela: 'cad_mdfe', entidade: 'MDF-e', registroId: m.codigo, acao: 'A', descricao: `MDF-e ${rotulo(m)} ${r.reaberto ? 'reaberto: a SEFAZ não tem o encerramento' : 'atualizado pela consulta na SEFAZ'}`,
				antes: { situacao: m.situacao_nome, ...(r.reaberto ? { data_encerramento: m.transmissao.data_encerramento } : {}) },
				depois: { situacao: nomeSituacao(r.situacao) }, rotulos: { ...ROTULOS_SITUACAO, data_encerramento: 'Data do encerramento' },
			});
		}
		res.json(r);
	} catch (erro) {
		responderSysnf(res, erro, 'consultar o MDF-e na SEFAZ');
	}
};

// ------------------------------------------------------------------ encerrar, encerrar por XML e cancelar

const ROTULOS_EVENTO = {
	situacao: 'Situação', protocolo_evento: 'Protocolo do evento', data_encerramento: 'Data do encerramento', cidade_encerramento: 'Cidade do encerramento', justificativa: 'Justificativa',
};
const nomeAmbiente = (a) => (a === 'producao' ? 'Produção' : 'Homologação');
/** Evento não concluído: tentativa no log e, quando a consulta na SEFAZ mudou a situação (`atualizado`), o histórico. */
async function naoConcluido(req, titulo, quem, erro, registroId) {
	await auditoria.logDesktop(req, '5', `${titulo}: ${quem}; NÃO CONCLUÍDO; ${String(erro.message || '').slice(0, 600)}`);
	if (!erro.atualizado) return;
	await auditoria.registrar(req, {
		tabela: 'cad_mdfe', entidade: 'MDF-e', registroId, acao: 'A', descricao: `MDF-e ${quem} atualizado pela consulta na SEFAZ`,
		antes: { situacao: 'Autorizado' }, depois: { situacao: nomeSituacao(erro.situacao) }, rotulos: ROTULOS_EVENTO,
	});
}

/** Registra o encerramento no log do desktop e no histórico (o MDF-e que não está no SAX, pela chave). */
async function registrarEncerramento(req, { registroId, quem, antes, porXml, r }) {
	const { log } = r;
	await auditoria.logDesktop(req, '5', `ENCERRAMENTO DE MDF-e PELO SYSNF${porXml ? ' (VIA XML)' : ''}: ${quem}; Chave: ${log.chave}; Protocolo: ${log.protocolo}; Data: ${log.data}; Cidade: ${log.cidade}; Ambiente: ${nomeAmbiente(log.ambiente)}`);
	await auditoria.registrar(req, {
		tabela: 'cad_mdfe', entidade: 'MDF-e', registroId, acao: 'A', descricao: `MDF-e ${quem} encerrado${porXml ? ' por XML' : ''}`,
		antes: { situacao: antes }, depois: { situacao: 'Encerrado', protocolo_evento: log.protocolo, data_encerramento: log.data, cidade_encerramento: log.cidade }, rotulos: ROTULOS_EVENTO,
	});
}

/** GET /mdfe/:id/previa_encerramento — o que impede e a data e a cidade sugeridas (exige 033.20). */
module.exports.previaEncerramento = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.encerrar, 'encerrar MDF-e')) return;
		await lerLiberado(req);
		res.json(await mdfeEventos.previaEncerramento(codigoReal(req)));
	} catch (erro) {
		responderSysnf(res, erro, 'conferir o encerramento do MDF-e');
	}
};

/** POST /mdfe/:id/encerrar { data, municipio } — encerra na SEFAZ (exige 033.20). */
module.exports.encerrar = async function (req, res) {
	let m = null;
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.encerrar, 'encerrar MDF-e')) return;
		m = await lerLiberado(req);
		const { data, municipio } = req.body || {};
		const r = await mdfeEventos.encerrar(codigoReal(req), { data, municipio });
		await registrarEncerramento(req, { registroId: m.codigo, quem: rotulo(m), antes: m.situacao_nome, r });
		res.json(r.resposta);
	} catch (erro) {
		if (m && erro && erro.codigo) await naoConcluido(req, 'ENCERRAMENTO DE MDF-e PELO SYSNF', rotulo(m), erro, m.codigo);
		responderSysnf(res, erro, 'encerrar o MDF-e');
	}
};

/** GET /mdfe/:id/previa_cancelamento — o que impede cancelar (exige 033.03). */
module.exports.previaCancelamento = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.cancelar, 'cancelar MDF-e')) return;
		await lerLiberado(req);
		res.json(await mdfeEventos.previaCancelamento(codigoReal(req)));
	} catch (erro) {
		responderSysnf(res, erro, 'conferir o cancelamento do MDF-e');
	}
};

/** POST /mdfe/:id/cancelar { justificativa } — cancela na SEFAZ (exige 033.03). */
module.exports.cancelar = async function (req, res) {
	let m = null;
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.cancelar, 'cancelar MDF-e')) return;
		m = await lerLiberado(req);
		const { resposta, log } = await mdfeEventos.cancelar(codigoReal(req), { justificativa: (req.body || {}).justificativa });
		await auditoria.logDesktop(req, '5', `CANCELAMENTO DE MDF-e PELO SYSNF: ${rotulo(m)}; Chave: ${log.chave}; Protocolo: ${log.protocolo}; Ambiente: ${nomeAmbiente(log.ambiente)}; Justificativa: ${log.justificativa}`);
		await auditoria.registrar(req, {
			tabela: 'cad_mdfe', entidade: 'MDF-e', registroId: m.codigo, acao: 'A', descricao: `MDF-e ${rotulo(m)} cancelado`,
			antes: { situacao: m.situacao_nome }, depois: { situacao: 'Cancelado', protocolo_evento: log.protocolo, justificativa: log.justificativa }, rotulos: ROTULOS_EVENTO,
		});
		res.json(resposta);
	} catch (erro) {
		if (m && erro && erro.codigo) await naoConcluido(req, 'CANCELAMENTO DE MDF-e PELO SYSNF', rotulo(m), erro, m.codigo);
		responderSysnf(res, erro, 'cancelar o MDF-e');
	}
};

/** POST /mdfe/encerrar_xml/previa { xml } — lê e confere o arquivo, sem enviar (exige 033.20). */
module.exports.previaEncerrarXml = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.encerrar, 'encerrar MDF-e')) return;
		const r = await mdfeEventos.previaXml((req.body || {}).xml, opcoesDoUsuario(req));
		res.json({ ...r, id: r.id ? helper.verificarCodificarPk(r.id) : null });
	} catch (erro) {
		responderSysnf(res, erro, 'ler o XML do MDF-e');
	}
};

/** POST /mdfe/encerrar_xml { xml, data, municipio } — encerra pelo arquivo, esteja ou não no SAX (exige 033.20). */
module.exports.encerrarXml = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.encerrar, 'encerrar MDF-e')) return;
		const { xml, data, municipio } = req.body || {};
		const r = await mdfeEventos.encerrarXml({ xml, data, municipio }, opcoesDoUsuario(req));
		await registrarEncerramento(req, {
			registroId: r.id ? helper.verificarCodificarPk(r.id) : r.log.chave, quem: `série ${r.serie} nº ${r.numero}${r.id ? '' : ' (não está no MaestriaTech)'}`, antes: 'Autorizado', porXml: true, r,
		});
		res.json(r.resposta);
	} catch (erro) {
		if (erro && erro.codigo && erro.chave_acesso) await naoConcluido(req, 'ENCERRAMENTO DE MDF-e PELO SYSNF (VIA XML)', `Chave: ${erro.chave_acesso}`, erro, erro.registro_id ? helper.verificarCodificarPk(erro.registro_id) : null);
		responderSysnf(res, erro, 'encerrar o MDF-e pelo XML');
	}
};

/** GET /mdfe/:id/damdfe — DAMDFE em PDF (exige 033.02). */
module.exports.damdfe = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.damdfe, 'imprimir o DAMDFE')) return;
		await lerLiberado(req);
		const r = await sysnf.damdfe(codigoReal(req));
		res.set('Content-Type', r.tipo).set('Content-Disposition', `inline; filename="${r.nome.replace(/[^\w.-]/g, '')}"`).send(r.buffer);
	} catch (erro) {
		responderSysnf(res, erro, 'gerar o DAMDFE');
	}
};

/** DELETE /mdfe/:id — um ou vários códigos separados por vírgula, tudo ou nada (exige 033.04 e 033.09). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.excluir, 'excluir MDF-e')) return;
		const excluidos = await mdfes.excluir(req.params.id, opcoesDoUsuario(req));
		for (const m of excluidos) {
			await auditoria.registrar(req, {
				tabela: 'cad_mdfe', entidade: 'MDF-e', registroId: m.codigo, acao: 'E', descricao: `${m.serie_nome || m.serie}-${m.numero}`,
				antes: { empresa: m.empresa, numero: m.numero, situacao: m.situacao_nome, placa: m.veiculo.placa, emissao: m.transmissao.data_emissao },
				rotulos: { empresa: 'Empresa', numero: 'Número', situacao: 'Situação', placa: 'Placa', emissao: 'Emissão' },
			});
		}
		res.json({ message: excluidos.length === 1 ? `MDF-e ${excluidos[0].numero} excluído.` : `${excluidos.length} MDF-e excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) MDF-e');
	}
};
