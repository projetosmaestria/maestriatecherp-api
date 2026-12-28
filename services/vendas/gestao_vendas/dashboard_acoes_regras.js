const { ErroBaixa } = require('../../financeiro/baixa/banco');

/*
 * Regras puras das ações do Dashboard da Gestão de Vendas (etapa 2, decisões de 05/12/2026), a partir do desktop:
 *   - Efetuar contato        GESTAOVENDAS/forms_consulta/u_consultaContatosEfetuadosCliente.pas
 *   - Agendar retorno        GESTAOVENDAS/forms_cadastro/u_frmRetornoCliente.pas (concluir/reagendar: _Shared/uAvisos.pas)
 *   - Atualizar tel./e-mail  VENDAS/AlteraEMail.pas
 *   - Alteração automática   GESTAOVENDAS/forms_consulta/u_consultaDiasRecadastroClientes.pas (a lista) e
 *                            _Shared/uClienteUtils.pas (a rotina que troca o vendedor, cuja regra a previsão segue)
 *
 * Diferenças do desktop:
 *   - canal Skype só aparece nos registros antigos (não é oferecido em contatos novos);
 *   - retorno no passado é recusado;
 *   - a lista de alteração automática usa a regra da rotina (histórico de vendedores, rede/grupo e o vendedor que não
 *     troca automaticamente), e não a data de atribuição do vendedor, que podia mostrar quem não ia perder o cliente;
 *   - o histórico "ALTERAÇÃO TELEFONE OU EMAIL" sai sem o erro de digitação "TEELFONE".
 */

const texto = (v) => String(v ?? '').trim();
const exigir = (c, msg) => { if (!c) throw new ErroBaixa(422, msg); };
const p2 = (n) => String(n).padStart(2, '0');

/** Canais oferecidos para contato novo (cad_clie_auditoria.STATUS). Skype fica só nos registros antigos. */
const CANAIS_NOVOS = { TELEFONE: 'Telefone', WHATSAPP: 'WhatsApp', EMAIL: 'E-mail', OUTRO: 'Outro' };
const LIMITE_MENSAGEM = 5000;
/** Dias antes da troca automática em que o cliente entra na lista "perde a carteira" (como o desktop: parâmetro − 15). */
const JANELA_ALTERACAO = 15;

/** Contato efetuado: canal da lista, mensagem obrigatória e efetivado (S/N). */
function contato(corpo = {}) {
	const canal = texto(corpo.canal).toUpperCase();
	const mensagem = texto(corpo.mensagem);
	const erros = [];
	if (!CANAIS_NOVOS[canal]) erros.push('Escolha o canal utilizado.');
	if (!mensagem) erros.push('Escreva o que foi tratado no contato.');
	if (mensagem.length > LIMITE_MENSAGEM) erros.push(`A mensagem pode ter até ${LIMITE_MENSAGEM} caracteres.`);
	if (erros.length) throw new ErroBaixa(422, erros.join(' '), { erros });
	return { canal, mensagem, efetivado: corpo.efetivado === true || corpo.efetivado === 'S' || corpo.efetivado === 'true' };
}

const dataBr = (d) => d.split('-').reverse().join('/');

/**
 * Retorno agendado: data (AAAA-MM-DD) e hora (HH:MM) no futuro, responsável e observação (vazia → "Agendou retorno
 * para dd/mm/aaaa hh:mm", o texto do desktop sem forçar maiúsculas). agora: Date.
 */
function retorno(corpo = {}, agora = new Date()) {
	const data = texto(corpo.data).slice(0, 10);
	const hora = texto(corpo.hora).slice(0, 5);
	const responsavel = Number(corpo.responsavel) || 0;
	const erros = [];
	const dataOk = /^\d{4}-\d{2}-\d{2}$/.test(data) && !Number.isNaN(Date.parse(`${data}T00:00:00Z`)) && data > '1900-01-01';
	const horaOk = /^([01]\d|2[0-3]):[0-5]\d$/.test(hora);
	if (!responsavel) erros.push('Escolha o responsável pelo retorno.');
	if (!dataOk) erros.push('Informe a data do retorno.');
	if (!horaOk) erros.push('Informe a hora do retorno.');
	if (dataOk && horaOk) {
		const [a, m, d] = data.split('-').map(Number);
		const [h, mi] = hora.split(':').map(Number);
		if (new Date(a, m - 1, d, h, mi) <= agora) erros.push('O retorno precisa ser numa data e hora futuras.');
	}
	const observacao = texto(corpo.observacao);
	if (observacao.length > LIMITE_MENSAGEM) erros.push(`A observação pode ter até ${LIMITE_MENSAGEM} caracteres.`);
	if (erros.length) throw new ErroBaixa(422, erros.join(' '), { erros });
	return {
		responsavel, dataHora: `${data} ${hora}:00`,
		observacao: observacao || `Agendou retorno para ${dataBr(data)} ${hora}`,
	};
}

/** E-mail com usuário, @ e domínio com ponto (a conferência do desktop), sem espaços, vírgula ou ponto e vírgula. */
const emailValido = (e) => /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(e);

/**
 * Lista de e-mails (array ou texto separado por ";" ou ","): sem espaços, sem repetidos (sem diferenciar maiúsculas) e
 * todos válidos. Devolve { lista, invalidos }.
 */
function emails(valor) {
	const brutos = (Array.isArray(valor) ? valor : String(valor ?? '').split(/[;,]/)).map((e) => texto(e).replace(/\s+/g, '')).filter(Boolean);
	const vistos = new Set();
	const lista = [];
	const invalidos = [];
	for (const e of brutos) {
		if (!emailValido(e)) { invalidos.push(e); continue; }
		const k = e.toLowerCase();
		if (vistos.has(k)) continue;
		vistos.add(k);
		lista.push(e);
	}
	return { lista, invalidos };
}

/** Celular: vazio ou com DDD (10 ou 11 dígitos), gravado como o usuário digitou (cad_clie.CELULAR tem 15 posições). */
function celular(valor) {
	const t = texto(valor);
	if (!t) return '';
	let digitos = t.replace(/\D/g, '');
	if (digitos.length >= 12 && digitos.startsWith('55')) digitos = digitos.slice(2); // +55 do país
	exigir(digitos.length >= 10 && digitos.length <= 11, 'Informe o celular com DDD (10 ou 11 números).');
	return t.length <= 15 && !/^\+?55\D/.test(t) ? t : `(${digitos.slice(0, 2)})${digitos.slice(2, -4)}-${digitos.slice(-4)}`;
}

/** Telefone e e-mails do cliente (tela Atualizar telefone/e-mail). */
function telefoneEmail(corpo = {}) {
	const c = emails(corpo.emails);
	const cob = emails(corpo.emails_cobranca);
	const erros = [];
	if (c.invalidos.length) erros.push(`E-mail inválido: ${c.invalidos.join(', ')}.`);
	if (cob.invalidos.length) erros.push(`E-mail de cobrança inválido: ${cob.invalidos.join(', ')}.`);
	let cel = '';
	try { cel = celular(corpo.celular); } catch (e) { erros.push(e.message); }
	if (erros.length) throw new ErroBaixa(422, erros.join(' '), { erros });
	return { celular: cel, email: c.lista.join(';'), email_cobranca: cob.lista.join(';') };
}

/** Mensagem do histórico do cliente (cad_clie_auditoria, STATUS "ALTERAÇÃO TELEFONE OU EMAIL"), como o desktop. */
function mensagemTelefoneEmail(antes, depois) {
	return `EMAIL CLIENTE DE : ${texto(antes.email)} -> PARA : ${texto(depois.email)}\r\n\r\n`
		+ `EMAIL COBRANÇA DE : ${texto(antes.email_cobranca)} -> PARA : ${texto(depois.email_cobranca)}\r\n\r\n`
		+ `TELEFONE CELULAR DE : ${texto(antes.celular)} -> PARA : ${texto(depois.celular)}`;
}

const diasOu = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/**
 * Previsão da troca automática de vendedor (TClienteUtils, rotina do desktop) para um cliente:
 *   - sem rede/grupo: troca quando os dias desde a última compra (sem compra conta como o limite) e desde a última troca
 *     de vendedor (histórico; sem histórico, o recadastro ou o cadastro) chegam ao limite;
 *   - com rede/grupo: vale a menor quantidade de dias de toda a rede (compra e troca), que precisa passar do limite;
 *     rede em que ninguém comprou não troca.
 * c = { dias_compra, dias_troca, rede }, rede = { compra, troca } (mínimos da rede), dias = parâmetro.
 * Devolve os dias que faltam (0 = troca na próxima execução) ou null quando não troca.
 */
function previsao(c, rede, dias) {
	if (!(dias > 0)) return null;
	if (Number(c.rede) > 0) {
		const compra = diasOu(rede && rede.compra);
		if (compra === null) return null;
		const troca = diasOu(rede && rede.troca);
		const efetivo = Math.min(compra, troca === null ? dias : troca);
		return Math.max(0, dias + 1 - efetivo);
	}
	const compra = diasOu(c.dias_compra);
	const troca = diasOu(c.dias_troca);
	const efetivo = Math.min(compra === null ? dias : compra, troca === null ? dias : troca);
	return Math.max(0, dias - efetivo);
}

/** Faixa de cor da lista (desktop: até 5 dias vermelho, 6 a 10 amarelo, 11 a 15 verde). */
function faixa(restantes) {
	if (restantes === null || restantes === undefined) return null;
	if (restantes <= 5) return 'vermelho';
	if (restantes <= 10) return 'amarelo';
	return 'verde';
}

/** Data/hora local 'AAAA-MM-DD HH:MM:SS'. */
function agoraTexto(d = new Date()) {
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/** Observação do cliente (obs_cli): texto obrigatório, até 5.000 caracteres. */
function observacao(corpo = {}) {
	const texto = String(corpo.observacao || '').trim();
	if (!texto) throw new ErroBaixa(422, 'Escreva a observação.');
	if (texto.length > 5000) throw new ErroBaixa(422, 'A observação aceita até 5000 caracteres.');
	return texto;
}

module.exports = {
	observacao,
	CANAIS_NOVOS, JANELA_ALTERACAO, LIMITE_MENSAGEM, contato, retorno, emails, celular, telefoneEmail, mensagemTelefoneEmail,
	previsao, faixa, agoraTexto,
};
