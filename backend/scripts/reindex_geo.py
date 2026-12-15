"""Проверка районов и участков. Без --apply изменения откатываются."""

import argparse

from sqlalchemy import text

from app.config import get_settings
from app.core.rules import UNNAMED_ROAD, format_address, segment_index
from app.db import SessionLocal
from app.modules.planned_repair.service import recalc_streets


def rebuild_routes(session):
    # Осторожно соединяем лишь непрерывные цепочки. Не меняем нумерацию
    # существующих предложений и не склеиваем развилки или служебные проезды.
    result = session.execute(
        text("""
        WITH lines AS (
            SELECT name,street_group,district_id,
                (ST_Dump(ST_LineMerge(ST_Collect(geom::geometry ORDER BY id)))).geom AS line
            FROM streets
            WHERE name<>:unnamed AND district_id IS NOT NULL AND street_group IS NOT NULL
            GROUP BY name,street_group,district_id HAVING count(*)>1
        ), members AS (
            SELECT s.id,l.line,count(*) OVER (PARTITION BY s.id) hits
            FROM lines l JOIN streets s USING(name,street_group,district_id)
            WHERE NOT ST_IsClosed(l.line) AND ST_IsSimple(l.line)
              AND l.line && s.geom::geometry AND ST_Covers(l.line,s.geom::geometry)
        ), routes AS (
            SELECT min(m.id) AS root, array_agg(m.id) ids, ST_Normalize(line) AS path
            FROM members m JOIN streets s ON s.id=m.id
            LEFT JOIN planned_repair_proposals p ON p.street_id=m.id
            GROUP BY line HAVING count(*)>1 AND count(p.id)=0 AND max(hits)=1
                AND count(s.route_id)=0
                AND abs(sum(ST_Length(s.geom::geometry))-ST_Length(line))<1e-9
        )
        UPDATE streets s SET route_id=r.root,
            route_geom=CASE WHEN s.id=r.root THEN r.path END
        FROM routes r WHERE s.id=ANY(r.ids) RETURNING s.id
    """),
        {"unnamed": UNNAMED_ROAD},
    )
    return list(result.scalars())


def run(session):
    session.execute(
        text(
            "LOCK TABLE streets,requests,planned_repair_proposals "
            "IN SHARE ROW EXCLUSIVE MODE NOWAIT"
        )
    )
    if not session.scalar(text("SELECT count(*) FROM districts WHERE boundary IS NOT NULL")):
        raise ValueError("Сначала загрузите границы районов")
    changed = session.execute(
        text("""
        WITH checked AS (
            SELECT s.id,(SELECT d.id FROM districts d WHERE ST_Covers(
                d.boundary,ST_LineInterpolatePoint(s.geom::geometry,0.5))
                ORDER BY d.id LIMIT 1) new_id
            FROM streets s WHERE NOT s.district_manual AND s.osm_id IS NOT NULL
        )
        UPDATE streets s SET district_id=c.new_id FROM checked c
        WHERE c.id=s.id AND s.district_id IS DISTINCT FROM c.new_id
        RETURNING s.id,s.district_id
    """)
    ).all()
    print(
        "Изменения районов дорог:",
        len(changed),
        "без покрытия:",
        sum(r.district_id is None for r in changed),
    )
    print(
        "Дороги с предложениями, защищённые от перенумерации:",
        session.scalar(text("SELECT count(distinct street_id) FROM planned_repair_proposals")),
    )
    ids = rebuild_routes(session)
    print("Фрагментов в новых цепочках:", len(ids))
    rows = session.execute(
        text("""
        SELECT r.id,r.street_id,r.district_id,r.house_number,r.address,r.segment_idx,
            s.name,s.district_manual,d.id AS new_id,d.name AS district,
            ST_LineLocatePoint(ST_Transform(root.route_geom,32645),
                ST_Transform(r.location::geometry,32645)) AS fraction,
            ST_Length(ST_Transform(root.route_geom,32645)) AS metres,
            (SELECT b.house_number FROM buildings b
             WHERE lower(trim(b.street_name))=lower(trim(s.name))
             AND ST_DWithin(b.geom,r.location,:radius)
             ORDER BY ST_Distance(b.geom,r.location),b.id LIMIT 1) AS house
        FROM requests r LEFT JOIN streets s ON s.id=r.street_id
        LEFT JOIN streets root ON root.id=s.route_id
        LEFT JOIN LATERAL (SELECT id,name FROM districts
            WHERE ST_Covers(boundary,r.location::geometry) ORDER BY id LIMIT 1) d ON true
        ORDER BY r.id
    """),
        {"radius": get_settings().building_match_radius_m},
    ).all()
    touched = []
    for r in rows:
        district = r.district_id if r.district_manual else r.new_id
        house = r.house_number if r.district_manual else r.house
        address = r.address if r.district_manual else format_address(r.name, house, r.district)
        idx = segment_index(r.fraction, r.metres) if r.metres else r.segment_idx
        if (district, house, address, idx) != (
            r.district_id,
            r.house_number,
            r.address,
            r.segment_idx,
        ):
            touched.append(r.id)
            session.execute(
                text(
                    "UPDATE requests SET district_id=:district, address=:address,"
                    " house_number=:house, segment_idx=:idx,version=version+1"
                    " WHERE id=:id"
                ),
                dict(district=district, address=address, house=house, idx=idx, id=r.id),
            )
    print("Изменения заявок:", len(touched), touched)
    recalc_streets(session, ids)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    with SessionLocal() as session:
        run(session)
        if args.apply:
            session.commit()
            print("Сохранено")
        else:
            session.rollback()
            print("Предпросмотр. Изменения отменены.")
