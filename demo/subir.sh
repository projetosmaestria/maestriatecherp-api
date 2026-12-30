#!/bin/bash
# Sobe o ambiente de demonstração:
#  - API demo na porta 3030 (DB_PREFIX=demo, sem as rotinas agendadas — sem-cron.js)
#  - front saxweb-demo (container) na porta 8095 apontando para essa API
#  - Conciliadora simulada na porta 3099 (demo/conciliadora_simulada.js)
#  - ProJuris simulado na porta 3098 (demo/projuris_simulado.js)
#  - XKEYchat simulado na porta 3097 (demo/xkeychat_simulado.js; o webhook de situação volta para a API demo)
#  - Assinatura eletrônica simulada na porta 3096 (demo/assinatura_simulado.js; XKEY Assinatura e D4Sign, com retorno)
#  - Magento 2 simulado na porta 3094 (demo/magento2_simulado.js; a integração da empresa 1 aponta para ele)
#  - Loja Integrada simulada na porta 3095 (demo/lojaintegrada_simulado.js; a integração da empresa 1 aponta para ela)
#  - SIS eCommerce simulada na porta 3085 (demo/sisecommerce_simulado.js; a integração da empresa 1 aponta para ela)
#  - API do distribuidor simulada na porta 3077 (demo/distribuidor_simulado.js; a integração da empresa 1 aponta para ela)
#  - Commerceplus simulada na porta 3079 e FTP fictício das fotos na 3080 (demo/commerceplus_simulado.js; a integração da empresa 1 aponta para eles)
#  - Wapstore simulada na porta 3107 (demo/wapstore_simulado.js; a integração da empresa 1 aponta para ela)
#  - Demander simulada na porta 3083 (demo/demander_simulado.js; a integração Demander da empresa 1 aponta para ela)
#  - AnyMarket simulada na porta 3104 (demo/anymarket_simulado.js; a integração AnyMarket da empresa 1 aponta para ela)
#  - Xkey Marketplace (Plug4Market) simulada na porta 3093 (demo/plug4market_simulado.js; a integração da empresa 1 aponta para ela)
#  - SEFAZ simulada na porta 3092 (a 3095 é do iFood simulado do módulo Food) (demo/sefaz_dfe_simulado.js; Distribuição DF-e e eventos dos documentos fiscais recebidos)
#  - Portal GNRE simulado na porta 3108 (demo/gnre_simulado.js; transmissão e consulta da guia GNRE do faturamento)
#  - Pagamentos do Sicoob simulados na porta 3112 (demo/sicoob_pagamentos_simulado.js; convênio de pagamento da API)
#  - Qive simulada na porta 3109 (demo/qive_simulado.js; Notas Fiscais e Conhecimentos de Transporte Qive da empresa 3)
#  - Sicoob simulado na porta 3091 (demo/sicoob_simulado.js; cobrança registrada: a API demo chama o simulador no lugar do Sicoob)
#  - Cresol simulada na porta 3092 (demo/cresol_simulado.js; a API demo chama o simulador no lugar da Cresol)
#  - Inter simulado na porta 3089 e Itaú simulado na porta 3088 (demo/inter_simulado.js e demo/itau_simulado.js; cobrança registrada)
#  - Google simulado na porta 3087 (demo/google_agenda_simulado.js; OAuth e Calendar do Google Agenda da agenda)
#  - Receita simulada na porta 3086 (demo/receita_cbs_simulada.js; créditos da CBS)
#  - XKEY Pagamentos simulado na porta 3082 (demo/xkey_pagamentos_simulado.js; link de pagamento; a integração da empresa 1 aponta para ele)
#  - BB Pay simulado na porta 3078 (demo/bbpay_simulado.js; link de pagamento do Banco do Brasil; a integração da empresa 1 aponta para ele)
#  - Datafrete simulada na porta 3084 (demo/datafrete_simulado.js; cotação de fretes; a integração da empresa 1 aponta para ela)
#  - Correios simulados na porta 3101 (demo/correios_simulado.js; etiqueta do faturamento)
#  - PIX simulado na porta 3090 (demo/pix_simulado.js; cobrança PIX do SAX PDV no Sicredi, Sicoob, Inter e Itaú)
#  - SysNF simulado na porta 3049 (demo/sysnf_simulado.js; NFC-e do SAX PDV, inclusive a contingência offline)
# Reexecutar reinicia os dois. Log da API: $TMPDIR/saxweb-demo/api.log
#
# Variáveis opcionais: PORTA_API (3030), PORTA_FRONT (8095), PORTA_CONCILIADORA (3099), FRONT_DIR (../saxweb3.0, ao lado da pasta da API),
#                      IMAGEM_FRONT (saxweb30-app), VOLUME_VENDOR (saxweb30_vendor),
#                      MODULOS_DIR (../saxweb-modulos: módulos contratados à parte, montados no front e lidos pela API; a licença
#                      de cada um no demo é a variável <MODULO>_ATIVO=S, passada ao rodar este script)
set -euo pipefail

PORTA_API="${PORTA_API:-3030}"
PORTA_FRONT="${PORTA_FRONT:-8095}"
FRONT_DIR="${FRONT_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/saxweb3.0}"
IMAGEM_FRONT="${IMAGEM_FRONT:-saxweb30-app}"
VOLUME_VENDOR="${VOLUME_VENDOR:-saxweb30_vendor}"
MODULOS_DIR="${MODULOS_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/saxweb-modulos}"
PASTA_API="$(cd "$(dirname "$0")/.." && pwd)"
RUN="${TMPDIR:-/tmp}/saxweb-demo"; mkdir -p "$RUN"

# --- Conciliadora simulada (a API demo chama este endereço no lugar da Conciliadora) ---
PORTA_CONCILIADORA="${PORTA_CONCILIADORA:-3099}"
if [ -f "$RUN/conciliadora.pid" ] && kill -0 "$(cat "$RUN/conciliadora.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/conciliadora.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/conciliadora_simulada.js" "$PORTA_CONCILIADORA" > "$RUN/conciliadora.log" 2>&1 &
echo $! > "$RUN/conciliadora.pid"

# --- ProJuris simulado (o cliente só tem produção: a API demo nunca chama o ProJuris de verdade) ---
PORTA_PROJURIS="${PORTA_PROJURIS:-3098}"
if [ -f "$RUN/projuris.pid" ] && kill -0 "$(cat "$RUN/projuris.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/projuris.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/projuris_simulado.js" "$PORTA_PROJURIS" > "$RUN/projuris.log" 2>&1 &
echo $! > "$RUN/projuris.pid"

# --- XKEYchat simulado (não há conta de teste: a API demo nunca chama o XKEYchat de verdade) ---
PORTA_XKEYCHAT="${PORTA_XKEYCHAT:-3097}"
if [ -f "$RUN/xkeychat.pid" ] && kill -0 "$(cat "$RUN/xkeychat.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/xkeychat.pid")"; sleep 1
fi
# Situação das mensagens volta pelo webhook da empresa 1 do demo (chave fixa gravada por demo/dados/xkeychat.js)
XKEYCHAT_SIMULADO_WEBHOOK="http://127.0.0.1:$PORTA_API/whatsapp/xkeychat/webhook/demo0xkeychat0webhook0empresa01" \
  nohup node "$(dirname "$0")/xkeychat_simulado.js" "$PORTA_XKEYCHAT" > "$RUN/xkeychat.log" 2>&1 &
echo $! > "$RUN/xkeychat.pid"

# --- Assinatura eletrônica simulada (XKEY Assinatura e D4Sign: a API demo nunca chama as plataformas de verdade) ---
PORTA_ASSINATURA="${PORTA_ASSINATURA:-3096}"
if [ -f "$RUN/assinatura.pid" ] && kill -0 "$(cat "$RUN/assinatura.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/assinatura.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/assinatura_simulado.js" "$PORTA_ASSINATURA" > "$RUN/assinatura.log" 2>&1 &
echo $! > "$RUN/assinatura.pid"

# --- Magento 2 simulado (nenhum teste chama loja de verdade; a integração da empresa 1 do demo aponta para cá) ---
PORTA_MAGENTO2="${PORTA_MAGENTO2:-3094}"
if [ -f "$RUN/magento2.pid" ] && kill -0 "$(cat "$RUN/magento2.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/magento2.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/magento2_simulado.js" "$PORTA_MAGENTO2" > "$RUN/magento2.log" 2>&1 &
echo $! > "$RUN/magento2.pid"
# Chave fictícia SÓ do demo para cifrar o token/as chaves OAuth gravados na base demo (nunca use em servidor real)
MAGENTO2_CHAVE_DEMO="${MAGENTO2_CHAVE_DEMO:-6d61676e746f322d64656d6f2d63686176652d66696374696369612d30303031}"

# --- Loja Integrada simulada (nenhum teste chama a loja de verdade; a integração da empresa 1 do demo aponta para cá) ---
PORTA_LOJAINTEGRADA="${PORTA_LOJAINTEGRADA:-3095}"
if [ -f "$RUN/lojaintegrada.pid" ] && kill -0 "$(cat "$RUN/lojaintegrada.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/lojaintegrada.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/lojaintegrada_simulado.js" "$PORTA_LOJAINTEGRADA" > "$RUN/lojaintegrada.log" 2>&1 &
echo $! > "$RUN/lojaintegrada.pid"
# Chave fictícia SÓ do demo para cifrar as chaves da loja gravadas na base demo (nunca use em servidor real)
LOJAINTEGRADA_CHAVE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-lojaintegrada').digest('hex'))")"

# --- SIS eCommerce simulada (nenhum teste chama a loja de verdade; a integração da empresa 1 do demo aponta para cá) ---
PORTA_SISECOMMERCE="${PORTA_SISECOMMERCE:-3085}"
if [ -f "$RUN/sisecommerce.pid" ] && kill -0 "$(cat "$RUN/sisecommerce.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/sisecommerce.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/sisecommerce_simulado.js" "$PORTA_SISECOMMERCE" > "$RUN/sisecommerce.log" 2>&1 &
echo $! > "$RUN/sisecommerce.pid"
# Chave fictícia SÓ do demo para cifrar o token da loja gravado na base demo (nunca use em servidor real)
SISECOMMERCE_CHAVE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-sisecommerce').digest('hex'))")"
# --- API do distribuidor simulada (nenhum teste chama a API de verdade; a integração da empresa 1 do demo aponta para cá) ---
PORTA_DISTRIBUIDOR="${PORTA_DISTRIBUIDOR:-3077}"
if [ -f "$RUN/distribuidor.pid" ] && kill -0 "$(cat "$RUN/distribuidor.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/distribuidor.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/distribuidor_simulado.js" "$PORTA_DISTRIBUIDOR" > "$RUN/distribuidor.log" 2>&1 &
echo $! > "$RUN/distribuidor.pid"
# Chave fictícia SÓ do demo para cifrar o acesso gravado na base demo (nunca use em servidor real)
DISTRIBUIDOR_CHAVE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-distribuidor').digest('hex'))")"
# --- Commerceplus simulada, com o FTP das fotos (nenhum teste chama a loja de verdade; a integração da empresa 1 do demo aponta para cá) ---
PORTA_COMMERCEPLUS="${PORTA_COMMERCEPLUS:-3079}"
PORTA_COMMERCEPLUS_FTP="${PORTA_COMMERCEPLUS_FTP:-3080}"
if [ -f "$RUN/commerceplus.pid" ] && kill -0 "$(cat "$RUN/commerceplus.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/commerceplus.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/commerceplus_simulado.js" "$PORTA_COMMERCEPLUS" "$PORTA_COMMERCEPLUS_FTP" > "$RUN/commerceplus.log" 2>&1 &
echo $! > "$RUN/commerceplus.pid"
# Chave fictícia SÓ do demo para cifrar o acesso da loja gravado na base demo (nunca use em servidor real)
COMMERCEPLUS_CHAVE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-commerceplus').digest('hex'))")"
# --- Tray simulada, com o FTP das fotos (nenhum teste chama a loja de verdade; a integração da empresa 1 do demo aponta para cá) ---
PORTA_TRAY="${PORTA_TRAY:-3105}"
PORTA_TRAY_FTP="${PORTA_TRAY_FTP:-3106}"
if [ -f "$RUN/tray.pid" ] && kill -0 "$(cat "$RUN/tray.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/tray.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/tray_simulado.js" "$PORTA_TRAY" "$PORTA_TRAY_FTP" > "$RUN/tray.log" 2>&1 &
echo $! > "$RUN/tray.pid"
# Chave fictícia SÓ do demo para cifrar o acesso da loja gravado na base demo (nunca use em servidor real)
TRAY_CHAVE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-tray').digest('hex'))")"
# --- Wapstore simulada (nenhum teste chama a loja de verdade; a integração da empresa 1 do demo aponta para cá) ---
PORTA_WAPSTORE="${PORTA_WAPSTORE:-3107}"
if [ -f "$RUN/wapstore.pid" ] && kill -0 "$(cat "$RUN/wapstore.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/wapstore.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/wapstore_simulado.js" "$PORTA_WAPSTORE" > "$RUN/wapstore.log" 2>&1 &
echo $! > "$RUN/wapstore.pid"
# Chave fictícia SÓ do demo para cifrar o acesso da loja gravado na base demo (nunca use em servidor real)
WAPSTORE_CHAVE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-wapstore').digest('hex'))")"
# --- Demander simulada (nenhum teste chama a Demander de verdade; a integração da empresa 1 do demo aponta para cá) ---
PORTA_DEMANDER="${PORTA_DEMANDER:-3083}"
if [ -f "$RUN/demander.pid" ] && kill -0 "$(cat "$RUN/demander.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/demander.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/demander_simulado.js" "$PORTA_DEMANDER" > "$RUN/demander.log" 2>&1 &
echo $! > "$RUN/demander.pid"
# Chave fictícia SÓ do demo para cifrar o token da Demander gravado na base demo (nunca use em servidor real)
DEMANDER_CHAVE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-demander').digest('hex'))")"
# --- Mercos simulada (as bases do servidor de testes têm tokens REAIS de produção: o demo só fala com o simulador; a
# integração da empresa 1 do demo aponta para cá — demo/dados/mercos.js) ---
PORTA_MERCOS="${PORTA_MERCOS:-3085}"
if [ -f "$RUN/mercos.pid" ] && kill -0 "$(cat "$RUN/mercos.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/mercos.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/mercos_simulado.js" "$PORTA_MERCOS" > "$RUN/mercos.log" 2>&1 &
echo $! > "$RUN/mercos.pid"
# Chave fictícia SÓ do demo para cifrar os tokens da Mercos gravados na base demo (nunca use em servidor real)
MERCOS_CHAVE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-mercos').digest('hex'))")"
# --- AnyMarket simulada (nenhum teste chama a AnyMarket de verdade; a integração da empresa 1 do demo aponta para cá —
# demo/dados/anymarket.js) ---
PORTA_ANYMARKET="${PORTA_ANYMARKET:-3104}"
if [ -f "$RUN/anymarket.pid" ] && kill -0 "$(cat "$RUN/anymarket.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/anymarket.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/anymarket_simulado.js" "$PORTA_ANYMARKET" > "$RUN/anymarket.log" 2>&1 &
echo $! > "$RUN/anymarket.pid"
# Chave fictícia SÓ do demo para cifrar o token gravado na base demo (nunca use em servidor real)
ANYMARKET_CHAVE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-anymarket').digest('hex'))")"

# --- Xkey Marketplace (Plug4Market) simulada (as bases do servidor de testes têm acessos REAIS de produção: o demo só fala
# com o simulador; a integração da empresa 1 do demo aponta para cá — demo/dados/xkey_marketplace.js) ---
PORTA_PLUG4MARKET="${PORTA_PLUG4MARKET:-3093}"
if [ -f "$RUN/plug4market.pid" ] && kill -0 "$(cat "$RUN/plug4market.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/plug4market.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/plug4market_simulado.js" "$PORTA_PLUG4MARKET" > "$RUN/plug4market.log" 2>&1 &
echo $! > "$RUN/plug4market.pid"
# Chave fictícia SÓ do demo para cifrar o usuário, a senha e o token gravados na base demo (nunca use em servidor real)
PLUG4MARKET_CHAVE_DEMO="${PLUG4MARKET_CHAVE_DEMO:-706c7567346d61726b65742d64656d6f2d63686176652d666963746963696131}"
# --- SEFAZ simulada (Distribuição DF-e e eventos): nenhum teste nem o demo chama a SEFAZ de verdade (nem homologação) ---
PORTA_SEFAZ="${PORTA_SEFAZ:-3092}"
if [ -f "$RUN/sefaz_dfe.pid" ] && kill -0 "$(cat "$RUN/sefaz_dfe.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/sefaz_dfe.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/sefaz_dfe_simulado.js" "$PORTA_SEFAZ" > "$RUN/sefaz_dfe.log" 2>&1 &
echo $! > "$RUN/sefaz_dfe.pid"
SEFAZ_SIM="https://127.0.0.1:$PORTA_SEFAZ"
# --- Portal GNRE simulado (transmissão e consulta da guia do faturamento) ---
PORTA_GNRE="${PORTA_GNRE:-3108}"
if [ -f "$RUN/gnre.pid" ] && kill -0 "$(cat "$RUN/gnre.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/gnre.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/gnre_simulado.js" "$PORTA_GNRE" > "$RUN/gnre.log" 2>&1 &
echo $! > "$RUN/gnre.pid"
GNRE_SIM="https://127.0.0.1:$PORTA_GNRE"
# --- Qive simulada (NF-e e CT-e fictícios; a API demo nunca chama a Qive de verdade) ---
PORTA_QIVE="${PORTA_QIVE:-3109}"
if [ -f "$RUN/qive.pid" ] && kill -0 "$(cat "$RUN/qive.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/qive.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/qive_simulado.js" "$PORTA_QIVE" > "$RUN/qive.log" 2>&1 &
echo $! > "$RUN/qive.pid"
# Chave fictícia SÓ do demo para cifrar os certificados A1 fictícios gravados na base demo (nunca use em servidor real)
DFE_CHAVE_DEMO="${DFE_CHAVE_DEMO:-64666520636861766520666963746963696120646f2064656d6f203030303031}"

# --- Módulos contratados à parte: cada módulo pode trazer <módulo>/api/demo/ambiente.sh, lido aqui antes de subir a API
# (sobe os simuladores do módulo e exporta as variáveis que a API demo usa; recebe RUN, PORTA_API e PASTA_API). Nada daqui
# chama serviço de verdade: os simuladores ficam nesta máquina.
if [ -d "$MODULOS_DIR" ]; then
  for AMBIENTE_MODULO in "$MODULOS_DIR"/*/api/demo/ambiente.sh; do
    [ -f "$AMBIENTE_MODULO" ] || continue
    # shellcheck source=/dev/null
    . "$AMBIENTE_MODULO"
  done
fi

# --- API ---
if [ -f "$RUN/api.pid" ] && kill -0 "$(cat "$RUN/api.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/api.pid")"; sleep 1
fi
PID_PORTA="$(lsof -tiTCP:"$PORTA_API" -sTCP:LISTEN 2>/dev/null || true)"
if [ -n "$PID_PORTA" ]; then
  echo "A porta $PORTA_API está ocupada pelo processo $PID_PORTA (não iniciado por este script). Encerre-o antes." >&2
  exit 1
fi
cd "$PASTA_API"
# --- Sicoob simulado (cobrança registrada: a API demo nunca chama o Sicoob de verdade) ---
PORTA_SICOOB="${PORTA_SICOOB:-3091}"
if [ -f "$RUN/sicoob.pid" ] && kill -0 "$(cat "$RUN/sicoob.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/sicoob.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/sicoob_simulado.js" "$PORTA_SICOOB" > "$RUN/sicoob.log" 2>&1 &
echo $! > "$RUN/sicoob.pid"
# --- Pagamentos do Sicoob simulados (PIX, boleto, TED e transferência a fornecedores; nada sai da máquina) ---
PORTA_SICOOB_PAG="${PORTA_SICOOB_PAG:-3112}"
if [ -f "$RUN/sicoob_pagamentos.pid" ] && kill -0 "$(cat "$RUN/sicoob_pagamentos.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/sicoob_pagamentos.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/sicoob_pagamentos_simulado.js" "$PORTA_SICOOB_PAG" > "$RUN/sicoob_pagamentos.log" 2>&1 &
echo $! > "$RUN/sicoob_pagamentos.pid"
# --- Cresol simulada (cobrança registrada pela API da Cresol; nada sai da máquina) ---
PORTA_CRESOL="${PORTA_CRESOL:-3092}"
if [ -f "$RUN/cresol.pid" ] && kill -0 "$(cat "$RUN/cresol.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/cresol.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/cresol_simulado.js" "$PORTA_CRESOL" > "$RUN/cresol.log" 2>&1 &
echo $! > "$RUN/cresol.pid"
# --- Inter e Itaú simulados (cobrança registrada pela API de cada banco; nada sai da máquina) ---
PORTA_INTER="${PORTA_INTER:-3089}"
PORTA_ITAU="${PORTA_ITAU:-3088}"
for SIM in inter itau; do
  if [ -f "$RUN/$SIM.pid" ] && kill -0 "$(cat "$RUN/$SIM.pid")" 2>/dev/null; then
    kill "$(cat "$RUN/$SIM.pid")"; sleep 1
  fi
done
nohup node "$(dirname "$0")/inter_simulado.js" "$PORTA_INTER" > "$RUN/inter.log" 2>&1 &
echo $! > "$RUN/inter.pid"
nohup node "$(dirname "$0")/itau_simulado.js" "$PORTA_ITAU" > "$RUN/itau.log" 2>&1 &
echo $! > "$RUN/itau.pid"
# --- Google simulado (OAuth e Calendar do Google Agenda da agenda; nada sai da máquina) ---
PORTA_GOOGLE="${PORTA_GOOGLE:-3087}"
if [ -f "$RUN/google.pid" ] && kill -0 "$(cat "$RUN/google.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/google.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/google_agenda_simulado.js" "$PORTA_GOOGLE" > "$RUN/google.log" 2>&1 &
echo $! > "$RUN/google.pid"
# --- Receita simulada (API de créditos da CBS; nada sai da máquina). Os dados são gravados por demo/dados/creditos_ibscbs.js ---
PORTA_RECEITA_CBS="${PORTA_RECEITA_CBS:-3086}"
if [ -f "$RUN/receita_cbs.pid" ] && kill -0 "$(cat "$RUN/receita_cbs.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/receita_cbs.pid")"; sleep 1
fi
RECEITA_CBS_DADOS="$RUN/receita_cbs.json" nohup node "$(dirname "$0")/receita_cbs_simulada.js" "$PORTA_RECEITA_CBS" > "$RUN/receita_cbs.log" 2>&1 &
echo $! > "$RUN/receita_cbs.pid"
# --- Datafrete simulada (cotação de fretes; nada sai da máquina). A integração da empresa 1 aponta para cá — demo/dados/datafrete.js ---
PORTA_DATAFRETE="${PORTA_DATAFRETE:-3084}"
if [ -f "$RUN/datafrete.pid" ] && kill -0 "$(cat "$RUN/datafrete.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/datafrete.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/datafrete_simulado.js" "$PORTA_DATAFRETE" > "$RUN/datafrete.log" 2>&1 &
echo $! > "$RUN/datafrete.pid"
# --- Correios simulados (etiqueta do faturamento; nada sai da máquina) — demo/dados/correios.js ---
PORTA_CORREIOS="${PORTA_CORREIOS:-3101}"
if [ -f "$RUN/correios.pid" ] && kill -0 "$(cat "$RUN/correios.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/correios.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/correios_simulado.js" "$PORTA_CORREIOS" > "$RUN/correios.log" 2>&1 &
echo $! > "$RUN/correios.pid"
# --- PIX simulado (cobrança imediata do SAX PDV nos quatro bancos; nada sai da máquina) ---
PORTA_PIX="${PORTA_PIX:-3090}"
if [ -f "$RUN/pix.pid" ] && kill -0 "$(cat "$RUN/pix.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/pix.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/pix_simulado.js" "$PORTA_PIX" > "$RUN/pix.log" 2>&1 &
echo $! > "$RUN/pix.pid"
# --- XKEY Pagamentos simulado (link de pagamento: a API demo nunca chama o serviço de verdade) ---
PORTA_XKEY_PAGAMENTOS="${PORTA_XKEY_PAGAMENTOS:-3082}"
if [ -f "$RUN/xkey_pagamentos.pid" ] && kill -0 "$(cat "$RUN/xkey_pagamentos.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/xkey_pagamentos.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/xkey_pagamentos_simulado.js" "$PORTA_XKEY_PAGAMENTOS" > "$RUN/xkey_pagamentos.log" 2>&1 &
echo $! > "$RUN/xkey_pagamentos.pid"
# --- BB Pay simulado (link de pagamento do Banco do Brasil: a API demo nunca chama o banco de verdade) ---
PORTA_BBPAY="${PORTA_BBPAY:-3078}"
if [ -f "$RUN/bbpay.pid" ] && kill -0 "$(cat "$RUN/bbpay.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/bbpay.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/bbpay_simulado.js" "$PORTA_BBPAY" > "$RUN/bbpay.log" 2>&1 &
echo $! > "$RUN/bbpay.pid"
# --- SysNF simulado (NFC-e do SAX PDV, com a rota da contingência; demo/dados/pdv.js aponta a empresa 1 para ele) ---
PORTA_SYSNF="${PORTA_SYSNF:-3049}"
if [ -f "$RUN/sysnf.pid" ] && kill -0 "$(cat "$RUN/sysnf.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/sysnf.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/sysnf_simulado.js" "$PORTA_SYSNF" > "$RUN/sysnf.log" 2>&1 &
echo $! > "$RUN/sysnf.pid"
# Chave dos acessos do Google Agenda no demo (só dados fictícios; derivada de um texto fixo)
CHAVE_GOOGLE_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-google-agenda').digest('hex'))")"
# Chave de criptografia das credenciais da cobrança no demo (só dados fictícios; derivada de um texto fixo)
CHAVE_COBRANCA_DEMO="$(node -e "console.log(require('crypto').createHash('sha256').update('saxweb-demo-cobranca').digest('hex'))")"

# As variáveis do ambiente prevalecem sobre o .env (dotenv não sobrescreve): o demo usa sempre o MySQL local
# (DEMO_DB_HOST/DEMO_DB_PORT) com uma empresa só (MULTI_EMPRESA=N), mesmo com o .env apontando para outra
# base ou com várias empresas. O serviço do SAX desktop (transmissão de notas, impressões: API_HOST) fica num endereço local
# fechado (porta 9): o .env pode apontar para um servidor real e nada do demo pode chegar a ele. O XKEYchat do demo aponta para o simulador (demo/dados/xkeychat.js grava a URL local);
# XKEYCHAT_LIBERADO e XKEYCHAT_AGENDADO ficam vazios (nada sai da máquina; sem rotinas agendadas)
XKEYCHAT_LIBERADO= XKEYCHAT_AGENDADO= \
MAGENTO2_LIBERADO= MAGENTO2_AGENDADO= MAGENTO2_CHAVE_CRIPTOGRAFIA="$MAGENTO2_CHAVE_DEMO" \
LOJAINTEGRADA_LIBERADO= LOJAINTEGRADA_AGENDADO= LOJAINTEGRADA_CHAVE_CRIPTOGRAFIA="$LOJAINTEGRADA_CHAVE_DEMO" \
SISECOMMERCE_LIBERADO= SISECOMMERCE_AGENDADO= SISECOMMERCE_CHAVE_CRIPTOGRAFIA="$SISECOMMERCE_CHAVE_DEMO" \
DISTRIBUIDOR_LIBERADO= DISTRIBUIDOR_AGENDADO= DISTRIBUIDOR_CHAVE_CRIPTOGRAFIA="$DISTRIBUIDOR_CHAVE_DEMO" \
COMMERCEPLUS_LIBERADO= COMMERCEPLUS_AGENDADO= COMMERCEPLUS_CHAVE_CRIPTOGRAFIA="$COMMERCEPLUS_CHAVE_DEMO" COMMERCEPLUS_URL_FOTOS="http://localhost:$PORTA_API" \
TRAY_LIBERADO= TRAY_AGENDADO= TRAY_CHAVE_CRIPTOGRAFIA="$TRAY_CHAVE_DEMO" TRAY_CONSUMER_KEY=aplicativo-ficticio-demo TRAY_CONSUMER_SECRET=segredo-ficticio-tray TRAY_URL_FOTOS="http://localhost:$PORTA_API" \
WAPSTORE_LIBERADO= WAPSTORE_AGENDADO= WAPSTORE_CHAVE_CRIPTOGRAFIA="$WAPSTORE_CHAVE_DEMO" \
DEMANDER_LIBERADO= DEMANDER_AGENDADO= DEMANDER_CHAVE_CRIPTOGRAFIA="$DEMANDER_CHAVE_DEMO" \
MERCOS_LIBERADO= MERCOS_AGENDADO= MERCOS_CHAVE_CRIPTOGRAFIA="$MERCOS_CHAVE_DEMO" \
ANYMARKET_LIBERADO= ANYMARKET_AGENDADO= ANYMARKET_CHAVE_CRIPTOGRAFIA="$ANYMARKET_CHAVE_DEMO" ANYMARKET_URL_FOTOS="http://localhost:$PORTA_API" \
PLUG4MARKET_LIBERADO= PLUG4MARKET_AGENDADO= PLUG4MARKET_CHAVE_CRIPTOGRAFIA="$PLUG4MARKET_CHAVE_DEMO" \
ASSINATURA_LIBERADA= ASSINATURA_RETORNO_URL="http://127.0.0.1:$PORTA_API" \
CONCILIADORA_URL_SIMULADA="http://127.0.0.1:$PORTA_CONCILIADORA/api" OPEN_FINANCE_SIMULADO=S \
PROJURIS_URL_API="http://127.0.0.1:$PORTA_PROJURIS" PROJURIS_URL_AUTH="http://127.0.0.1:$PORTA_PROJURIS/auth/token" PROJURIS_LIBERADO= PROJURIS_AGENDADO= \
DFE_LIBERADO= DFE_AGENDADO= DFE_CHAVE_CRIPTOGRAFIA="$DFE_CHAVE_DEMO" \
GNRE_LIBERADO= GNRE_URL_RECEPCAO_HOMOLOGACAO="$GNRE_SIM/GnreLoteRecepcao" GNRE_URL_RECEPCAO_PRODUCAO="$GNRE_SIM/GnreLoteRecepcao" \
GNRE_URL_RESULTADO_HOMOLOGACAO="$GNRE_SIM/GnreResultadoLote" GNRE_URL_RESULTADO_PRODUCAO="$GNRE_SIM/GnreResultadoLote" \
QIVE_LIBERADO= QIVE_URL_BASE="http://127.0.0.1:$PORTA_QIVE" CORREIOS_LIBERADO= CORREIOS_URL="http://127.0.0.1:$PORTA_CORREIOS" DATAFRETE_LIBERADO= CBS_LIBERADO= CBS_AGENDADO= APURACAO_CBS_ATIVO=S CBS_URL_API="http://127.0.0.1:$PORTA_RECEITA_CBS" MONITOR_CBS_DEMO=S MONITOR_CBS_EMAIL= \
DFE_URL_NFE_DIST_HOMOLOGACAO="$SEFAZ_SIM/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx" DFE_URL_NFE_DIST_PRODUCAO="$SEFAZ_SIM/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx" \
DFE_URL_NFE_EVENTO_HOMOLOGACAO="$SEFAZ_SIM/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx" DFE_URL_NFE_EVENTO_PRODUCAO="$SEFAZ_SIM/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx" \
DFE_URL_CTE_DIST_HOMOLOGACAO="$SEFAZ_SIM/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx" DFE_URL_CTE_DIST_PRODUCAO="$SEFAZ_SIM/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx" \
DFE_URL_CTE_EVENTO_HOMOLOGACAO="$SEFAZ_SIM/CTeRecepcaoEventoV4/CTeRecepcaoEventoV4.asmx" DFE_URL_CTE_EVENTO_PRODUCAO="$SEFAZ_SIM/CTeRecepcaoEventoV4/CTeRecepcaoEventoV4.asmx" \
COBRANCA_SICOOB_URL="http://127.0.0.1:$PORTA_SICOOB/cobranca-bancaria/v3" COBRANCA_SICOOB_TOKEN_URL="http://127.0.0.1:$PORTA_SICOOB/token" \
PAGAMENTO_BANCARIO_LIBERADO= PAGAMENTO_SICOOB_URL="http://127.0.0.1:$PORTA_SICOOB_PAG" PAGAMENTO_SICOOB_TOKEN_URL="http://127.0.0.1:$PORTA_SICOOB_PAG/token" \
COBRANCA_CRESOL_URL="http://127.0.0.1:$PORTA_CRESOL" COBRANCA_CRESOL_TOKEN_URL="http://127.0.0.1:$PORTA_CRESOL/token" COBRANCA_CRESOL_APP_SECRET=segredo-demo-cresol \
COBRANCA_INTER_URL="http://127.0.0.1:$PORTA_INTER" COBRANCA_ITAU_URL="http://127.0.0.1:$PORTA_ITAU" \
PDV_PIX_SIMULADOR_URL="http://127.0.0.1:$PORTA_PIX" SYSNF_TOKEN=token-app-demo \
COBRANCA_CHAVE_CRIPTOGRAFIA="$CHAVE_COBRANCA_DEMO" COBRANCA_MOVIMENTO_ESPERA_MS=300 \
GOOGLE_AGENDA_CLIENT_ID=cliente-demo-google GOOGLE_AGENDA_CLIENT_SECRET=segredo-demo-google GOOGLE_AGENDA_CHAVE="$CHAVE_GOOGLE_DEMO" \
GOOGLE_AGENDA_REDIRECT_URI="http://localhost:$PORTA_API/google_agenda/retorno" GOOGLE_AGENDA_AGENDADO= \
GOOGLE_AGENDA_AUTH_URL="http://127.0.0.1:$PORTA_GOOGLE/o/oauth2/v2/auth" GOOGLE_AGENDA_TOKEN_URL="http://127.0.0.1:$PORTA_GOOGLE/token" \
GOOGLE_AGENDA_REVOKE_URL="http://127.0.0.1:$PORTA_GOOGLE/revoke" GOOGLE_AGENDA_API_URL="http://127.0.0.1:$PORTA_GOOGLE/calendar/v3" \
API_HOST=127.0.0.1 API_PORT=9 \
MULTI_EMPRESA=N DB_HOST="${DEMO_DB_HOST:-127.0.0.1}" DB_PORT="${DEMO_DB_PORT:-3307}" DB_PREFIX=demo PORT="$PORTA_API" nohup node -r ./demo/sem-cron.js app.js > "$RUN/api.log" 2>&1 &
echo $! > "$RUN/api.pid"
for i in $(seq 1 30); do
  lsof -tiTCP:"$PORTA_API" -sTCP:LISTEN >/dev/null 2>&1 && break
  sleep 1
done
lsof -tiTCP:"$PORTA_API" -sTCP:LISTEN >/dev/null 2>&1 || { echo "A API não subiu; veja $RUN/api.log" >&2; tail -20 "$RUN/api.log" >&2; exit 1; }
echo "API demo: http://localhost:$PORTA_API (PID $(cat "$RUN/api.pid"), log $RUN/api.log)"

# --- Front ---
# O endereço da API que o navegador usa vem do API_URL_PUBLICA (api_config.js lê window.SAX_API, preenchido pelo
# template); as variáveis do container prevalecem sobre o .env do front, então o demo aponta sempre para a API demo,
# com uma empresa só (MULTI_EMPRESA=N, login sem CNPJ). SCHEMA=demo libera os recursos exclusivos de empresa que
# incluem o demo em app/Config/Empresas.php (ex.: Previsão de carregamento), para os prints da wiki.
docker rm -f saxweb-demo >/dev/null 2>&1 || true
# Token da aplicação da base demo (parametro_api_sax): o .env do front pode estar com o de outra base (ex.: a de teste),
# e o front montado aqui lê esse .env — sem isto, a API demo recusa as chamadas (401)
TOKEN_DEMO="$(node -e "require('./demo/token').tokenAplicacao().then((t) => console.log(t || ''))" 2>/dev/null || true)"
[ -n "$TOKEN_DEMO" ] || echo "Aviso: token da aplicação da base demo não encontrado (parametro_api_sax); o front usa o API_TOKEN do .env." >&2
# Módulos instalados: a pasta fica ao lado do front no container (/var/www/saxweb-modulos, o padrão do front)
MONTAR_MODULOS=()
if [ -d "$MODULOS_DIR" ]; then MONTAR_MODULOS=(-v "$MODULOS_DIR":/var/www/saxweb-modulos:ro); fi
docker run -d --name saxweb-demo -p "$PORTA_FRONT":80 \
  -v "$FRONT_DIR":/var/www/html -v "$VOLUME_VENDOR":/var/www/html/vendor ${MONTAR_MODULOS[@]+"${MONTAR_MODULOS[@]}"} \
  -e API_URL="http://host.docker.internal:$PORTA_API" -e API_URL_PUBLICA="http://localhost:$PORTA_API" \
  ${TOKEN_DEMO:+-e API_TOKEN="$TOKEN_DEMO"} -e MULTI_EMPRESA=N -e SCHEMA=demo "$IMAGEM_FRONT" >/dev/null
echo "Front demo: http://localhost:$PORTA_FRONT (container saxweb-demo)"
echo "Sessão logada: $(dirname "$0")/sessao.sh [SID]   — ou entre com o usuário demo / senha Demo@2026"
